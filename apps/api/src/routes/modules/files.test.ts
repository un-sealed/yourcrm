import { beforeEach, describe, expect, test } from "bun:test"
import { MemoryRateLimiter, type Session } from "@unsealed-crm/auth"
import { createFilesService } from "@unsealed-crm/crm/src/files"
import {
  createMemoryFilesStore,
  createMemoryFileStorage,
} from "@unsealed-crm/crm/src/files/testing"
import { StorageUnavailableError } from "@unsealed-crm/storage"
import { makeSession } from "@unsealed-crm/testing"
import { Hono } from "hono"
import type { AppEnv } from "../../hono-env"
import { createRoutes, openApiPaths } from "./files"

const WS = crypto.randomUUID()
const BODY = new TextEncoder().encode("%PDF-1.7 hello")
const PDF = { fileName: "offer.pdf", mimeType: "application/pdf", sizeBytes: BODY.length }

/** The real service over files that live in memory, behind the real routes. */
function setup(session: Session | null = makeSession({ role: "admin", workspaceId: WS })) {
  const store = createMemoryFilesStore()
  const storage = createMemoryFileStorage()
  const service = createFilesService({
    store,
    storage,
    audit: async () => undefined,
    limits: { maxFileBytes: 100, workspaceBytes: 300 },
  })
  const limiter = new MemoryRateLimiter({ maxAttempts: 5, windowMs: 60_000 })
  const clientFor = (who: Session | null) => {
    const app = new Hono<AppEnv>()
    app.use("*", async (c, next) => {
      c.set("session", who)
      c.set("requestId", "req-test")
      await next()
    })
    app.route("/files", createRoutes({ service, limiter }))
    return app
  }
  return { store, storage, clientFor, client: clientFor(session) }
}

type Answer = {
  status: number
  body: { data?: Record<string, unknown>; error?: { code: string; message: string } }
}

describe("api/files", () => {
  let context: ReturnType<typeof setup>
  const call = async (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    client = context.client,
  ): Promise<Answer> => {
    const res = await client.request(path, {
      method,
      ...(body === undefined
        ? {}
        : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    })
    return { status: res.status, body: (await res.json()) as Answer["body"] }
  }
  const start = async (input: object = {}) => {
    const { body } = await call("POST", "/files/uploads", { ...PDF, ...input })
    return body.data as { id: string; upload: { url: string; headers: Record<string, string> } }
  }
  const upload = async (input: object = {}) => {
    const started = await start(input)
    context.storage.receive(started.upload, BODY)
    await call("POST", `/files/uploads/${started.id}/confirm`)
    return started.id
  }

  beforeEach(() => {
    context = setup()
  })

  test("a file chosen for an email stays out of sight, and can be taken back", async () => {
    const { id, upload: link } = await start()
    context.storage.receive(link, BODY)
    const odd = await call("POST", `/files/uploads/${id}/confirm`, { forEmail: "yes" })
    expect([odd.status, odd.body.error?.code]).toEqual([400, "VALIDATION_ERROR"])
    const confirmed = await call("POST", `/files/uploads/${id}/confirm`, { forEmail: true })
    expect([confirmed.status, confirmed.body.data]).toEqual([200, expect.objectContaining({ id })])
    expect((await call("GET", "/files?limit=10")).body.data).toHaveLength(0)
    expect((await call("GET", `/files/${id}`)).status).toBe(404)
    const canceled = await call("DELETE", `/files/uploads/${id}`)
    expect(canceled.body.data).toEqual({ canceled: true })
    expect(context.storage.objects.size).toBe(0)
  })

  test("an upload from start to download", async () => {
    const started = await call("POST", "/files/uploads", PDF)
    expect(started.status).toBe(201)
    const { id, upload: link } = started.body.data as Awaited<ReturnType<typeof start>>
    expect(link).toMatchObject({ method: "PUT", headers: { "content-type": "application/pdf" } })

    const early = await call("POST", `/files/uploads/${id}/confirm`)
    expect([early.status, early.body.error?.code]).toEqual([409, "UPLOAD_INCOMPLETE"])
    expect((await call("GET", `/files/${id}`)).status).toBe(404)

    expect((await call("POST", `/files/uploads/${id}/renew`)).status).toBe(200)
    context.storage.receive(link, BODY)
    const confirmed = await call("POST", `/files/uploads/${id}/confirm`)
    expect(confirmed.status).toBe(200)
    expect(confirmed.body.data).toMatchObject({ id, fileName: "offer.pdf", preview: "pdf" })

    const list = await call("GET", "/files?limit=10")
    expect(list.body.data).toHaveLength(1)
    const saved = await call("GET", `/files/${id}/download-url`)
    expect(saved.body.data?.url).toContain("disposition=attachment")
    const shown = await call("GET", `/files/${id}/preview-url`)
    expect(shown.body.data?.url).toContain("disposition=inline")
    const limits = await call("GET", "/files/limits")
    expect(limits.body.data).toEqual({
      maxFileBytes: 100,
      workspaceBytes: 300,
      usedBytes: BODY.length,
    })
  })

  test("the client cannot name a place in the storage, and never learns one", async () => {
    const foreign = `${crypto.randomUUID()}/secret/offer.pdf`
    const started = await call("POST", "/files/uploads", { ...PDF, storageKey: foreign })
    expect(JSON.stringify(started.body)).not.toContain(foreign)
    const id = await upload()
    await call("PATCH", `/files/${id}`, { description: "x", storageKey: foreign })
    for (const row of context.store.rows.values()) expect(row.storageKey).toStartWith(`${WS}/`)
    for (const path of ["/files", `/files/${id}`]) {
      expect(JSON.stringify((await call("GET", path)).body)).not.toContain("torageKey")
    }
    // The routes that used to take a key from the client.
    expect((await context.client.request("/files", { method: "POST" })).status).toBe(404)
    expect((await context.client.request("/files/upload-url", { method: "POST" })).status).toBe(404)
  })

  test("answers what is wrong with an upload", async () => {
    const tried = async (input: object) => {
      const { status, body } = await call("POST", "/files/uploads", { ...PDF, ...input })
      return [status, body.error?.code]
    }
    expect(await tried({ sizeBytes: 101 })).toEqual([413, "FILE_TOO_LARGE"])
    expect(await tried({ fileName: "setup.exe" })).toEqual([415, "FILE_TYPE_NOT_ALLOWED"])
    expect(await tried({ sizeBytes: 0 })).toEqual([400, "VALIDATION_ERROR"])
    expect(await tried({ subjectType: "deal" })).toEqual([400, "VALIDATION_ERROR"])
    expect(await tried({ subjectType: "deal", subjectId: "x" })).toEqual([400, "VALIDATION_ERROR"])
    const subject = { subjectType: "deal", subjectId: crypto.randomUUID() }
    expect(await tried(subject)).toEqual([404, "NOT_FOUND"])
    for (let i = 0; i < 2; i += 1) await start({ sizeBytes: 100 })
    expect(await tried({})).toEqual([429, "RATE_LIMITED"])
  })

  test("answers when there is no room, when the wrong thing arrives, and when it is gone", async () => {
    const started = await start({ sizeBytes: 100 })
    await start({ sizeBytes: 100 })
    const id = await upload()
    const full = await call("POST", "/files/uploads", { ...PDF, sizeBytes: 100 })
    expect([full.status, full.body.error?.code]).toEqual([409, "STORAGE_FULL"])

    const key = context.store.rows.get(started.id)?.storageKey ?? ""
    context.storage.objects.set(key, { body: BODY, contentType: "application/pdf" })
    const wrong = await call("POST", `/files/uploads/${started.id}/confirm`)
    expect([wrong.status, wrong.body.error?.code]).toEqual([422, "UPLOAD_MISMATCH"])

    expect((await call("DELETE", `/files/uploads/${started.id}`)).status).toBe(200)
    expect((await call("DELETE", `/files/uploads/${started.id}`)).status).toBe(200)
    const late = await call("DELETE", `/files/uploads/${id}`)
    expect([late.status, late.body.error?.code]).toEqual([409, "UPLOAD_FINISHED"])

    context.storage.objects.clear()
    const gone = await call("GET", `/files/${id}/download-url`)
    expect([gone.status, gone.body.error?.code]).toEqual([410, "FILE_CONTENT_MISSING"])
  })

  test("says plainly when the storage does not answer", async () => {
    const id = await upload()
    const working = context.storage.forWorkspace
    context.storage.forWorkspace = (workspaceId) => ({
      ...working(workspaceId),
      head: () => Promise.reject(new StorageUnavailableError(new Error("ECONNREFUSED 10.0.0.7"))),
    })
    const { status, body } = await call("GET", `/files/${id}/download-url`)
    expect([status, body.error?.code]).toEqual([503, "STORAGE_UNAVAILABLE"])
    expect(body.error?.message).not.toContain("10.0.0.7")
  })

  test("trash, restore and delete for good", async () => {
    const id = await upload()
    expect((await call("PATCH", `/files/${id}`, { fileName: "new.pdf" })).body.data?.fileName).toBe(
      "new.pdf",
    )
    expect((await call("PATCH", `/files/${id}`, {})).status).toBe(400)
    expect((await call("DELETE", `/files/${id}/permanent`)).status).toBe(404)
    expect((await call("DELETE", `/files/${id}`)).status).toBe(200)
    expect((await call("GET", "/files")).body.data).toEqual([] as never)
    expect((await call("GET", "/files?deleted=true")).body.data).toHaveLength(1)
    expect((await call("POST", `/files/${id}/restore`)).status).toBe(200)
    await call("DELETE", `/files/${id}`)
    expect((await call("DELETE", `/files/${id}/permanent`)).status).toBe(200)
    expect((await call("GET", "/files?deleted=true")).body.data).toEqual([] as never)
    expect(context.storage.objects.size).toBe(0)
  })

  test("needs a session and the right role, and keeps workspaces apart", async () => {
    const id = await upload()
    const nobody = context.clientFor(null)
    const viewer = context.clientFor(makeSession({ role: "viewer", workspaceId: WS }))
    const stranger = context.clientFor(
      makeSession({ role: "owner", workspaceId: crypto.randomUUID() }),
    )
    for (const [method, path, body] of [
      ["GET", "/files"],
      ["GET", "/files/limits"],
      ["POST", "/files/uploads", PDF],
      ["POST", `/files/uploads/${id}/confirm`],
      ["POST", `/files/uploads/${id}/renew`],
      ["GET", `/files/${id}`],
      ["GET", `/files/${id}/download-url`],
      ["GET", `/files/${id}/preview-url`],
      ["PATCH", `/files/${id}`, { description: "x" }],
      ["DELETE", `/files/${id}`],
      ["DELETE", `/files/${id}/permanent`],
      ["POST", `/files/${id}/restore`],
    ] as const) {
      expect((await call(method, path, body, nobody)).status).toBe(401)
      if (path.includes(id)) expect((await call(method, path, body, stranger)).status).toBe(404)
    }
    expect((await call("POST", "/files/uploads", PDF, viewer)).status).toBe(403)
    expect((await call("DELETE", `/files/${id}`, undefined, viewer)).status).toBe(403)
  })

  test("is described for API users", () => {
    expect(Object.keys(openApiPaths)).toContain("/api/v1/files/uploads/{id}/confirm")
  })
})
