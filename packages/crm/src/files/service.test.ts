import { describe, expect, test } from "bun:test"
import { captureEvents, makeServiceContext, makeSession } from "@unsealed-crm/testing"
import { createFilesMaintenance, createFilesService, type FileAuditInput } from "./index"
import { createMemoryFilesStore, createMemoryFileStorage } from "./testing"

const WS = crypto.randomUUID()
const OTHER_WS = crypto.randomUUID()
const BODY = new TextEncoder().encode("%PDF-1.7 hello")
const PDF = { fileName: "offer.pdf", mimeType: "application/pdf", sizeBytes: BODY.length }

type Role = "owner" | "admin" | "member" | "viewer"

function setup(limits = { maxFileBytes: 100, workspaceBytes: 1_000 as number | null }) {
  const store = createMemoryFilesStore()
  const storage = createMemoryFileStorage()
  const audits: FileAuditInput[] = []
  const clock = { now: new Date("2027-01-02T10:00:00Z") }
  const now = () => clock.now
  const service = createFilesService({
    store,
    storage,
    limits,
    now,
    audit: async (input) => void audits.push(input),
  })
  const as = (role: Role, workspaceId = WS) =>
    makeServiceContext({ session: makeSession({ role, workspaceId }) })
  /** All three steps of an upload. */
  const upload = async (ctx: ReturnType<typeof as>, input: object = {}) => {
    const started = await service.startUpload(ctx, { ...PDF, ...input })
    expect(storage.receive(started.upload, BODY)).toBe(true)
    return service.confirmUpload(ctx, started.id)
  }
  const maintenance = createFilesMaintenance({ store, storage, now })
  return { store, storage, audits, clock, service, as, upload, maintenance }
}

type FileContext = ReturnType<ReturnType<typeof setup>["as"]>

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (err: { code?: string }) => err.code ?? String(err),
  )

describe("files/service upload", () => {
  test("becomes a file only when it has arrived, and says so once", async () => {
    const { service, storage, audits, as } = setup()
    const member = as("member")
    const events = captureEvents()
    try {
      const started = await service.startUpload(member, PDF)
      expect(started.upload.method).toBe("PUT")
      expect(started.upload.headers).toEqual({ "content-type": "application/pdf" })
      expect((await service.list(member, {})).data).toEqual([])
      expect(await code(service.get(member, started.id))).toBe("NOT_FOUND")
      expect(await code(service.getDownloadUrl(member, started.id))).toBe("NOT_FOUND")
      expect(await code(service.confirmUpload(member, started.id))).toBe("UPLOAD_INCOMPLETE")
      expect(events.events).toEqual([])

      storage.receive(started.upload, BODY)
      const file = await service.confirmUpload(member, started.id)
      expect(file.fileName).toBe("offer.pdf")
      expect(file.preview).toBe("pdf")
      expect((await service.list(member, {})).data.map((row) => row.id)).toEqual([started.id])

      // The answer got lost and the browser asks again.
      expect((await service.confirmUpload(member, started.id)).id).toBe(started.id)
      expect(events.events.map((event) => event.event)).toEqual(["file.uploaded"])
      expect(audits.map((row) => row.action)).toEqual(["create"])
    } finally {
      events.release()
    }
  })

  test("the storage key is in no answer, event or audit row", async () => {
    const { service, store, audits, as, upload } = setup()
    const admin = as("admin")
    const events = captureEvents()
    try {
      const file = await upload(admin)
      const key = store.rows.get(file.id)?.storageKey ?? "missing"
      expect(key).toStartWith(`${WS}/`)
      const answers = [
        file,
        await service.get(admin, file.id),
        await service.list(admin, {}),
        await service.update(admin, file.id, { description: "signed" }),
        await service.softDelete(admin, file.id),
        await service.restore(admin, file.id),
      ]
      const told = JSON.stringify([answers, events.events, audits])
      expect(told).not.toContain(key)
      expect(told).not.toContain("storageKey")
    } finally {
      events.release()
    }
  })

  test("a key sent by the client changes nothing", async () => {
    const { service, store, as } = setup()
    const started = await service.startUpload(as("member"), {
      ...PDF,
      storageKey: `${OTHER_WS}/secret/offer.pdf`,
      status: "ready",
      id: "x",
    })
    expect(store.rows.get(started.id)?.storageKey).toStartWith(`${WS}/`)
    expect(store.rows.get(started.id)?.status).toBe("pending")
  })

  test("another size or type than announced is thrown away, and may be tried again", async () => {
    const { service, store, storage, as } = setup()
    const member = as("member")
    const started = await service.startUpload(member, PDF)
    const key = store.rows.get(started.id)?.storageKey ?? ""
    for (const object of [
      { body: new Uint8Array(BODY.length + 1), contentType: "application/pdf" },
      { body: BODY, contentType: "text/html" },
    ]) {
      storage.objects.set(key, object)
      expect(await code(service.confirmUpload(member, started.id))).toBe("UPLOAD_MISMATCH")
      expect(storage.objects.has(key)).toBe(false)
    }
    const again = await service.renewUpload(member, started.id)
    expect(again.id).toBe(started.id)
    storage.receive(again.upload, BODY)
    expect((await service.confirmUpload(member, started.id)).id).toBe(started.id)
    expect(await code(service.renewUpload(member, started.id))).toBe("UPLOAD_FINISHED")
  })

  test("refuses what does not fit, in words", async () => {
    const { service, as } = setup({ maxFileBytes: 100, workspaceBytes: 250 })
    const member = as("member")
    const start = (input: object) => code(service.startUpload(member, { ...PDF, ...input }))
    expect(await start({ sizeBytes: 101 })).toBe("FILE_TOO_LARGE")
    expect(await start({ fileName: "setup.exe" })).toBe("FILE_TYPE_NOT_ALLOWED")
    expect(await start({ sizeBytes: 100 })).toBe("ok")
    expect(await start({ sizeBytes: 100 })).toBe("ok")
    expect(await start({ sizeBytes: 51 })).toBe("STORAGE_FULL")
    expect(await start({ sizeBytes: 50 })).toBe("ok")
    expect(await service.limits(member)).toEqual({
      maxFileBytes: 100,
      workspaceBytes: 250,
      usedBytes: 250,
    })
    await expect(service.startUpload(member, { ...PDF, sizeBytes: 0 })).rejects.toThrow()
  })

  test("without a limit there is always room", async () => {
    const { service, as } = setup({ maxFileBytes: 100, workspaceBytes: null })
    for (let i = 0; i < 20; i += 1) await service.startUpload(as("member"), PDF)
    expect((await service.limits(as("viewer"))).workspaceBytes).toBeNull()
  })

  test("canceling frees the space at once, and what arrives later is cleaned up", async () => {
    const { service, store, storage, maintenance, clock, as } = setup()
    const member = as("member")
    const started = await service.startUpload(member, PDF)
    storage.receive(started.upload, BODY)
    await service.cancelUpload(member, started.id)
    expect(storage.objects.size).toBe(0)
    expect((await service.limits(member)).usedBytes).toBe(0)
    expect(await code(service.confirmUpload(member, started.id))).toBe("NOT_FOUND")
    await service.cancelUpload(member, started.id)

    // The link still works for a few minutes. Somebody uses it.
    storage.receive(started.upload, BODY)
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 0, failed: 0 })
    clock.now = new Date(clock.now.getTime() + 2 * 3_600_000)
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 1, failed: 0 })
    expect([storage.objects.size, store.rows.size]).toEqual([0, 0])
  })

  test("canceling too late says that the file is there", async () => {
    const { service, as, upload } = setup()
    const member = as("member")
    const file = await upload(member)
    expect(await code(service.cancelUpload(member, file.id))).toBe("UPLOAD_FINISHED")
    expect((await service.get(member, file.id)).id).toBe(file.id)
  })
})

describe("files/service: a file chosen for an email", () => {
  /** The three steps, as the page does them while somebody writes an email. */
  async function choose({ service, storage }: ReturnType<typeof setup>, ctx: FileContext) {
    const started = await service.startUpload(ctx, PDF)
    storage.receive(started.upload, BODY)
    return service.confirmUpload(ctx, started.id, { forEmail: true })
  }

  test("is known to nobody else until the email is stored", async () => {
    const all = setup()
    const { service, store, audits, as } = all
    const [writer, colleague, admin] = [as("member"), as("member"), as("admin")]
    const events = captureEvents()
    try {
      const { id } = await choose(all, writer)
      expect((await service.confirmUpload(writer, id, { forEmail: true })).id).toBe(id)
      for (const ctx of [writer, colleague, admin]) {
        expect((await service.list(ctx, {})).data).toEqual([])
        expect(await code(service.getDownloadUrl(ctx, id))).toBe("NOT_FOUND")
      }
      for (const ctx of [colleague, admin]) {
        expect(await code(service.getForEmail(ctx, id))).toBe("NOT_FOUND")
        expect(await code(service.read(ctx, id))).toBe("NOT_FOUND")
        await service.cancelUpload(ctx, id)
      }
      expect(await service.getForEmail(writer, id)).toMatchObject({ id, draft: true })
      expect((await service.read(writer, id)).content).toEqual(BODY)
      expect((await service.limits(writer)).usedBytes).toBe(BODY.length)
      expect([events.events.length, audits.length]).toEqual([0, 0])

      // What storing the email does, in the same transaction.
      Object.assign(store.rows.get(id)!, { status: "ready", discardAfter: null })
      await service.draftsSent(writer, [id])
      expect((await service.list(admin, {})).data.map((file) => file.id)).toEqual([id])
      expect(await service.getForEmail(writer, id)).toMatchObject({ id, draft: false })
      expect(events.events.map((event) => event.event)).toEqual(["file.uploaded"])
      expect(audits.map((row) => row.action)).toEqual(["create"])
      expect(await code(service.cancelUpload(writer, id))).toBe("UPLOAD_FINISHED")
    } finally {
      events.release()
    }
  })

  test("is gone at once when it is taken out of the email again", async () => {
    const all = setup()
    const { service, storage, as } = all
    const writer = as("member")
    const { id } = await choose(all, writer)
    await service.cancelUpload(writer, id)
    expect(storage.objects.size).toBe(0)
    expect((await service.limits(writer)).usedBytes).toBe(0)
    expect(await code(service.getForEmail(writer, id))).toBe("NOT_FOUND")
  })

  test("one that is gone by the time its email is stored does not fail the email", async () => {
    const all = setup()
    const { service, audits, as } = all
    const writer = as("member")
    const { id } = await choose(all, writer)
    await service.cancelUpload(writer, id)
    await service.draftsSent(writer, [id])
    expect(audits).toEqual([])
  })

  test("goes away a week later when the email was never sent", async () => {
    const all = setup()
    const { store, storage, maintenance, clock, as } = all
    await choose(all, as("member"))
    const days = (count: number) => new Date(clock.now.getTime() + count * 24 * 3_600_000)
    const [early, late] = [days(6), days(8)]
    clock.now = early
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 0, failed: 0 })
    clock.now = late
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 1, failed: 0 })
    expect([store.rows.size, storage.objects.size]).toEqual([0, 0])
  })

  test("survives the clean-up when its email is sent at the same moment", async () => {
    const all = setup()
    const { store, storage, clock, as } = all
    const { id } = await choose(all, as("member"))
    clock.now = new Date(clock.now.getTime() + 8 * 24 * 3_600_000)
    const maintenance = createFilesMaintenance({
      storage,
      now: () => clock.now,
      store: {
        ...store,
        listRemovable: async (...args) => {
          const found = (await store.listRemovable(...args)).map((file) => ({ ...file }))
          Object.assign(store.rows.get(id)!, { status: "ready", discardAfter: null })
          return found
        },
      },
    })
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 0, failed: 0 })
    expect([store.rows.get(id)?.status, storage.objects.size]).toEqual(["ready", 1])
  })
})

describe("files/service access", () => {
  test("roles: viewers read, members add, admins delete", async () => {
    const { service, as, upload } = setup()
    const viewer = { ...as("viewer"), recordVisibility: "workspace" as const }
    const member = as("member")
    const file = await upload(member)
    expect((await service.get(viewer, file.id)).id).toBe(file.id)
    expect(await code(service.startUpload(viewer, PDF))).toBe("FORBIDDEN")
    expect(await code(service.confirmUpload(viewer, file.id))).toBe("FORBIDDEN")
    expect(await code(service.update(viewer, file.id, { description: "x" }))).toBe("FORBIDDEN")
    expect(await code(service.softDelete(member, file.id))).toBe("FORBIDDEN")
    expect(await code(service.list(member, { deleted: "true" }))).toBe("FORBIDDEN")
    expect(await code(service.removeForGood(member, file.id))).toBe("FORBIDDEN")
  })

  test("another workspace finds nothing, whatever it knows", async () => {
    const { service, as, upload } = setup()
    const file = await upload(as("owner"))
    const started = await service.startUpload(as("owner"), PDF)
    const stranger = as("owner", OTHER_WS)
    for (const attempt of [
      service.get(stranger, file.id),
      service.update(stranger, file.id, { description: "x" }),
      service.softDelete(stranger, file.id),
      service.getDownloadUrl(stranger, file.id),
      service.getPreviewUrl(stranger, file.id),
      service.read(stranger, file.id),
      service.confirmUpload(stranger, started.id),
      service.renewUpload(stranger, started.id),
    ]) {
      expect(await code(attempt)).toBe("NOT_FOUND")
    }
  })

  test("a row that names a place outside its workspace opens nothing", async () => {
    const { service, store, storage, as, upload, maintenance } = setup()
    const victim = as("owner", OTHER_WS)
    const secret = await upload(victim)
    const secretKey = store.rows.get(secret.id)?.storageKey ?? ""
    const thief = as("owner")
    const planted = await upload(thief)
    for (const key of [secretKey, `${WS}/../${secretKey}`, "s3://bucket/x", ""]) {
      Object.assign(store.rows.get(planted.id) ?? {}, { storageKey: key })
      for (const attempt of [
        service.getDownloadUrl(thief, planted.id),
        service.getPreviewUrl(thief, planted.id),
        service.read(thief, planted.id),
      ]) {
        expect(await code(attempt)).toBe("FILE_CONTENT_MISSING")
      }
    }
    // Nor can it be used to delete the other file.
    Object.assign(store.rows.get(planted.id) ?? {}, { storageKey: secretKey })
    await service.softDelete(thief, planted.id)
    await service.removeForGood(thief, planted.id)
    await maintenance.purgeDeletedFiles({ deletedBefore: new Date(Date.now() + 1_000) })
    expect(storage.objects.has(secretKey)).toBe(true)
  })

  test("a file follows the record it hangs on", async () => {
    const { service, store, as, upload } = setup()
    const anna = as("member")
    const ben = as("member")
    const deal = crypto.randomUUID()
    const onDeal = { subjectType: "deal", subjectId: deal }
    store.subjects.set(deal, { workspaceId: WS, ownerId: anna.actorId })

    const file = await upload(anna, onDeal)
    expect(await code(service.startUpload(ben, { ...PDF, ...onDeal }))).toBe("NOT_FOUND")
    expect(await code(service.getDownloadUrl(ben, file.id))).toBe("NOT_FOUND")
    expect((await service.list(ben, { subjectType: "deal", subjectId: deal })).data).toEqual([])
    expect(await code(service.get({ ...ben, recordVisibility: "workspace" }, file.id))).toBe("ok")

    // The deal goes to Ben, and its files with it, whoever uploaded them.
    store.subjects.set(deal, { workspaceId: WS, ownerId: ben.actorId })
    expect(await code(service.get(ben, file.id))).toBe("ok")
    expect(await code(service.get(anna, file.id))).toBe("NOT_FOUND")

    // Nobody can move a file to a record they cannot open.
    const loose = await upload(anna)
    expect(await code(service.update(anna, loose.id, onDeal))).toBe("NOT_FOUND")
    expect(await code(service.get(ben, loose.id))).toBe("NOT_FOUND")
  })

  test("reading the email a file was sent with is not enough to change it", async () => {
    const { service, store, as, upload } = setup()
    const [anna, ben] = [as("member"), as("member")]
    const deal = crypto.randomUUID()
    store.subjects.set(deal, { workspaceId: WS, ownerId: anna.actorId })
    const file = await upload(anna, { subjectType: "deal", subjectId: deal })
    store.mailed.add(file.id)

    expect(await code(service.getDownloadUrl(ben, file.id))).toBe("ok")
    for (const patch of [{ fileName: "mine.pdf" }, { subjectType: null, subjectId: null }]) {
      expect(await code(service.update(ben, file.id, patch))).toBe("NOT_FOUND")
    }
    expect(store.rows.get(file.id)).toMatchObject({ fileName: "offer.pdf", subjectId: deal })
    expect(await code(service.update(anna, file.id, { fileName: "final.pdf" }))).toBe("ok")
    // Not even a deal in the trash keeps an admin from it.
    store.subjects.delete(deal)
    expect(await code(service.update(as("admin"), file.id, { description: "old" }))).toBe("ok")
  })

  test("a started upload belongs to whoever started it", async () => {
    const { service, storage, as } = setup()
    const started = await service.startUpload(as("member"), PDF)
    storage.receive(started.upload, BODY)
    const admin = as("admin")
    expect(await code(service.confirmUpload(admin, started.id))).toBe("NOT_FOUND")
    expect(await code(service.renewUpload(admin, started.id))).toBe("NOT_FOUND")
    await service.cancelUpload(admin, started.id)
    expect(storage.objects.size).toBe(1)
  })
})

describe("files/service opening", () => {
  test("saves under its own name, shows only images and PDF", async () => {
    const { service, store, as, upload } = setup()
    const member = as("member")
    const name = '報告 "Q3"\r\nX-Evil: 1.pdf'
    const file = await upload(member, { fileName: name })
    const saved = new URL((await service.getDownloadUrl(member, file.id)).url).searchParams
    expect(saved.get("disposition")).toBe("attachment")
    expect(saved.get("name")).toBe('報告 "Q3" X-Evil: 1.pdf')
    const shown = new URL((await service.getPreviewUrl(member, file.id)).url).searchParams
    expect([shown.get("disposition"), shown.get("type")]).toEqual(["inline", "application/pdf"])

    for (const mimeType of ["text/html", "image/svg+xml", "text/plain", null]) {
      Object.assign(store.rows.get(file.id) ?? {}, { mimeType })
      expect(await code(service.getPreviewUrl(member, file.id))).toBe("PREVIEW_UNAVAILABLE")
      const link = new URL((await service.getDownloadUrl(member, file.id)).url).searchParams
      expect(link.get("disposition")).toBe("attachment")
      expect(link.get("type")).not.toMatch(/html|svg/)
    }
  })

  test("says so when the stored file is gone", async () => {
    const { service, storage, as, upload } = setup()
    const member = as("member")
    const file = await upload(member)
    expect((await service.read(member, file.id)).content).toEqual(BODY)
    storage.objects.clear()
    for (const attempt of [
      service.getDownloadUrl(member, file.id),
      service.getPreviewUrl(member, file.id),
      service.read(member, file.id),
    ]) {
      expect(await code(attempt)).toBe("FILE_CONTENT_MISSING")
    }
  })
})

describe("files/service trash", () => {
  test("back from the trash, or gone for good", async () => {
    const { service, storage, audits, as, upload } = setup()
    const admin = as("admin")
    const file = await upload(admin)
    await service.softDelete(admin, file.id)
    expect(await code(service.get(admin, file.id))).toBe("NOT_FOUND")
    expect((await service.list(admin, { deleted: "true" })).data).toHaveLength(1)
    expect((await service.limits(admin)).usedBytes).toBe(BODY.length)
    expect(await code(service.removeForGood(admin, crypto.randomUUID()))).toBe("NOT_FOUND")

    expect((await service.restore(admin, file.id)).deletedAt).toBeNull()
    expect(await code(service.restore(admin, file.id))).toBe("NOT_FOUND")
    expect(await code(service.removeForGood(admin, file.id))).toBe("NOT_FOUND")
    expect(storage.objects.size).toBe(1)

    await service.softDelete(admin, file.id)
    await service.removeForGood(admin, file.id)
    expect(storage.objects.size).toBe(0)
    expect((await service.limits(admin)).usedBytes).toBe(0)
    expect((await service.list(admin, { deleted: "true" })).data).toEqual([])
    expect(await code(service.restore(admin, file.id))).toBe("NOT_FOUND")
    expect(audits.map((row) => row.action)).toEqual([
      "create",
      "delete",
      "restore",
      "delete",
      "purge",
    ])
  })

  test("a file that is restored while somebody deletes it for good keeps its content", async () => {
    const { service, store, storage, audits, as, upload } = setup()
    const admin = as("admin")
    const file = await upload(admin)
    await service.softDelete(admin, file.id)
    const find = store.findVisible
    store.findVisible = async (...args) => {
      const found = await find(...args)
      // The other admin is faster from here on.
      if (args[2].deleted) await store.setDeleted(WS, file.id, false)
      return found
    }
    expect(await code(service.removeForGood(admin, file.id))).toBe("NOT_FOUND")
    expect(storage.objects.size).toBe(1)
    expect(await code(service.getDownloadUrl(admin, file.id))).toBe("ok")
    expect(audits.map((row) => row.action)).toEqual(["create", "delete"])
  })

  test("deleting for good works while the storage is down, the clean-up does the rest", async () => {
    const { service, store, storage, maintenance, clock, as, upload } = setup()
    const admin = as("admin")
    const file = await upload(admin)
    await service.softDelete(admin, file.id)
    const working = storage.forWorkspace
    storage.forWorkspace = (id) => ({
      ...working(id),
      remove: () => Promise.reject(new Error("storage is down")),
    })
    await service.removeForGood(admin, file.id)
    expect((await service.list(admin, { deleted: "true" })).data).toEqual([])
    expect((await service.limits(admin)).usedBytes).toBe(0)
    expect(storage.objects.size).toBe(1)

    storage.forWorkspace = working
    clock.now = new Date(clock.now.getTime() + 2 * 3_600_000)
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 1, failed: 0 })
    expect([store.rows.size, storage.objects.size]).toEqual([0, 0])
  })

  test("the clean-up keeps the row when the storage does not answer", async () => {
    const { service, store, storage, maintenance, as, upload } = setup()
    const admin = as("admin")
    const file = await upload(admin)
    await service.softDelete(admin, file.id)
    const deletedBefore = new Date(Date.now() + 1_000)
    const working = storage.forWorkspace
    storage.forWorkspace = (id) => ({
      ...working(id),
      remove: () => Promise.reject(new Error("storage is down")),
    })
    expect(await maintenance.purgeDeletedFiles({ deletedBefore })).toEqual({
      removed: 0,
      failed: 1,
    })
    expect(store.rows.size).toBe(1)
    storage.forWorkspace = working
    expect(await maintenance.purgeDeletedFiles({ deletedBefore })).toEqual({
      removed: 1,
      failed: 0,
    })
    expect([store.rows.size, storage.objects.size]).toEqual([0, 0])
  })
})

describe("files/service: files that came with an email", () => {
  const incoming = (
    { store }: ReturnType<typeof setup>,
    fileName: string,
    content: Uint8Array | null,
  ) => ({
    fileName,
    mimeType: null,
    load: async (maxBytes: number) => (content && content.byteLength <= maxBytes ? content : null),
    /** What linking it to the email does. */
    attach: async ({ id }: { id: string }) => {
      expect(store.rows.get(id)?.status).toBe("draft")
      Object.assign(store.rows.get(id)!, { status: "ready", discardAfter: null })
      return true
    },
  })

  test("are stored under a name that does not pretend, and belong to nobody", async () => {
    const all = setup()
    const { service, as } = all
    const file = await service.storeReceived(WS, incoming(all, "../of\nfer.pdf", BODY))
    expect(file).toMatchObject({
      fileName: ".._of fer.pdf",
      mimeType: "application/pdf",
      sizeBytes: BODY.length,
      createdBy: null,
      ownerId: null,
      attachedTo: null,
    })
    const { content } = await service.read(as("admin"), file!.id)
    expect(new TextDecoder().decode(content)).toBe("%PDF-1.7 hello")
  })

  test("programs, empty and too large ones are not kept", async () => {
    const all = setup()
    const { service, as } = all
    let asked = 0
    const program = incoming(all, "invoice.pdf.exe", BODY)
    const counted = { ...program, load: async () => ((asked += 1), BODY) }
    expect(await service.storeReceived(WS, counted)).toBeNull()
    expect(asked).toBe(0)
    for (const [name, size] of [
      ["empty.pdf", 0],
      ["film.pdf", 101],
    ] as const) {
      expect(await service.storeReceived(WS, incoming(all, name, new Uint8Array(size)))).toBeNull()
    }
    expect((await service.list(as("admin"), {})).data).toEqual([])
  })

  test("strangers cannot fill the last tenth of the space", async () => {
    const all = setup({ maxFileBytes: 100, workspaceBytes: 100 })
    const { service, as } = all
    const keep = (size: number) =>
      service.storeReceived(WS, incoming(all, "a.pdf", new Uint8Array(size)))
    expect(await keep(91)).toBeNull()
    expect(await keep(90)).not.toBeNull()
    expect((await service.limits(as("member"))).usedBytes).toBe(90)
  })

  test("the copy of a second delivery is thrown away, without a word", async () => {
    const all = setup()
    const { service, storage, audits, as } = all
    const events = captureEvents()
    try {
      const late = { ...incoming(all, "offer.pdf", BODY), attach: async () => false }
      expect(await service.storeReceived(WS, late)).toBeNull()
      expect((await service.limits(as("member"))).usedBytes).toBe(0)
      expect([storage.objects.size, events.events.length, audits.length]).toEqual([0, 0, 0])
    } finally {
      events.release()
    }
  })

  test("one that could not be linked is left to the clean-up, not to the list of files", async () => {
    const all = setup()
    const { service, storage, maintenance, clock, as } = all
    const broken = {
      ...incoming(all, "offer.pdf", BODY),
      attach: () => Promise.reject(new Error("database is down")),
    }
    await expect(service.storeReceived(WS, broken)).rejects.toThrow("database is down")
    expect((await service.list(as("admin"), {})).data).toEqual([])
    clock.now = new Date(clock.now.getTime() + 25 * 3_600_000)
    expect(await maintenance.removeUnfinishedUploads()).toEqual({ removed: 1, failed: 0 })
    expect(storage.objects.size).toBe(0)
  })
})
