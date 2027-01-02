import { afterEach, describe, expect, test } from "bun:test"
import { ApiError } from "@/lib/api-client"
import type { StartedUpload, StoredFile } from "./types"
import { createUpload, UploadError, type UploadPorts, type UploadProgress } from "./upload-client"

const picked = (content = "hello", name = "offer.pdf") =>
  new File([content], name, { type: "application/pdf" })

const stored = (id: string) => ({ id, fileName: "offer.pdf" }) as StoredFile

const refusal = (code: string, status = 409, message = `said ${code}`) =>
  new ApiError(code, message, status)

/** A server and a storage that do as they are told, and remember what was asked. */
function world(overrides: Partial<UploadPorts> = {}) {
  const calls: string[] = []
  let started = 0
  const link = (id: string, turn: string): StartedUpload => ({
    id,
    upload: { url: `https://storage/${id}/${turn}`, method: "PUT", headers: {}, expiresAt: "" },
  })
  const answers: UploadPorts = {
    start: async () => link(`file-${(started += 1)}`, "first"),
    renew: async (id) => link(id, "renewed"),
    confirm: async (id) => stored(id),
    cancel: async () => undefined,
    send: async (_link, file, { onProgress }) => {
      onProgress(file.size)
      return 200
    },
    ...overrides,
  }
  const ports: UploadPorts = {
    start: (source) => (calls.push("start"), answers.start(source)),
    renew: (id) => (calls.push(`renew ${id}`), answers.renew(id)),
    confirm: (id, forEmail) => {
      calls.push(`confirm ${id}${forEmail ? " for an email" : ""}`)
      return answers.confirm(id, forEmail)
    },
    cancel: (id) => (calls.push(`cancel ${id}`), answers.cancel(id)),
    send: (to, file, options) => (calls.push(`send ${to.url}`), answers.send(to, file, options)),
  }
  return { calls, ports }
}

const ignore = () => undefined

async function problemOf(run: Promise<unknown>): Promise<UploadError> {
  try {
    await run
  } catch (error) {
    if (error instanceof UploadError) return error
    throw error
  }
  throw new Error("expected a problem")
}

const browser = globalThis.navigator
function pretendOnline(onLine: boolean) {
  Object.defineProperty(globalThis, "navigator", { value: { onLine }, configurable: true })
}
afterEach(() => {
  Object.defineProperty(globalThis, "navigator", { value: browser, configurable: true })
})

describe("web/upload of one file", () => {
  test("says so when the file is for an email, also when it has to ask twice", async () => {
    let answers = 0
    const { calls, ports } = world({
      confirm: async (id) => {
        answers += 1
        if (answers === 1) throw new ApiError("SERVER_ERROR", "Try again.", 503)
        return stored(id)
      },
    })
    const upload = createUpload({ file: picked(), forEmail: true }, ports)
    await problemOf(upload.run(ignore))
    await upload.run(ignore)
    expect(calls.filter((call) => call.startsWith("confirm"))).toEqual([
      "confirm file-1 for an email",
      "confirm file-1 for an email",
    ])
  })

  test("asks for a link, sends the file, and has the server look at it", async () => {
    const { calls, ports } = world()
    const seen: UploadProgress[] = []
    const file = await createUpload({ file: picked() }, ports).run((step) => seen.push(step))
    expect(file.id).toBe("file-1")
    expect(calls).toEqual(["start", "send https://storage/file-1/first", "confirm file-1"])
    expect(seen).toEqual([
      { phase: "uploading", sentBytes: 5 },
      { phase: "checking", sentBytes: 5 },
    ])
  })

  test("a link that ran out is replaced once, without bothering anybody", async () => {
    const statuses = [403, 200]
    const { calls, ports } = world({ send: async () => statuses.shift() ?? 500 })
    await createUpload({ file: picked() }, ports).run(ignore)
    expect(calls).toEqual([
      "start",
      "send https://storage/file-1/first",
      "renew file-1",
      "send https://storage/file-1/renewed",
      "confirm file-1",
    ])
  })

  test("refused twice: says so, and the next try goes on with the same upload", async () => {
    const statuses = [403, 403, 200]
    const { calls, ports } = world({ send: async () => statuses.shift() ?? 500 })
    const upload = createUpload({ file: picked() }, ports)
    const problem = await problemOf(upload.run(ignore))
    expect(problem.message).toBe("The file storage did not take this file. Please try again.")
    expect(problem.canRetry).toBe(true)

    calls.length = 0
    await upload.run(ignore)
    expect(calls).toEqual(["renew file-1", "send https://storage/file-1/renewed", "confirm file-1"])
  })

  test("no answer from the storage: names it, because a wrong bucket setting looks like this", async () => {
    const { calls, ports } = world({ send: async () => 0 })
    const problem = await problemOf(createUpload({ file: picked() }, ports).run(ignore))
    expect(problem.message).toStartWith("Could not reach the file storage.")
    expect(problem.canRetry).toBe(true)
    expect(calls.filter((call) => call.startsWith("send"))).toHaveLength(2)
  })

  test("cut off after the last byte: asks whether the file is there before sending it again", async () => {
    const { calls, ports } = world({
      send: async (_link, file, { onProgress }) => {
        onProgress(file.size)
        return 0
      },
    })
    const file = await createUpload({ file: picked() }, ports).run(ignore)
    expect(file.id).toBe("file-1")
    expect(calls).toEqual(["start", "send https://storage/file-1/first", "confirm file-1"])
  })

  test("cut off after the last byte and not there: sends it again", async () => {
    const statuses = [0, 200]
    const answers: (() => Promise<StoredFile>)[] = [
      async () => Promise.reject(refusal("UPLOAD_INCOMPLETE")),
      async () => stored("file-1"),
    ]
    const { calls, ports } = world({
      send: async (_link, file, { onProgress }) => {
        onProgress(file.size)
        return statuses.shift() ?? 500
      },
      confirm: async () => (answers.shift() ?? answers[0]!)(),
    })
    await createUpload({ file: picked() }, ports).run(ignore)
    expect(calls).toEqual([
      "start",
      "send https://storage/file-1/first",
      "confirm file-1",
      "renew file-1",
      "send https://storage/file-1/renewed",
      "confirm file-1",
    ])
  })

  test("offline: one sentence, no second try behind people's backs", async () => {
    const { calls, ports } = world({
      send: async () => {
        pretendOnline(false)
        return 0
      },
    })
    const problem = await problemOf(createUpload({ file: picked() }, ports).run(ignore))
    expect(problem.message).toBe("You are offline. Reconnect and try again.")
    expect(problem.canRetry).toBe(true)
    expect(calls).toHaveLength(2)
  })

  test("the server's own sentences are shown, and say whether another try makes sense", async () => {
    const tooLarge = world({
      start: async () => Promise.reject(refusal("FILE_TOO_LARGE", 413, "This file is too large.")),
    })
    const first = await problemOf(createUpload({ file: picked() }, tooLarge.ports).run(ignore))
    expect(first.message).toBe("This file is too large.")
    expect(first.canRetry).toBe(false)

    const full = world({ start: async () => Promise.reject(refusal("STORAGE_FULL")) })
    const second = await problemOf(createUpload({ file: picked() }, full.ports).run(ignore))
    expect(second.canRetry).toBe(true)
  })

  test("an answer that is not ours, or none at all, still gives a sentence", async () => {
    const broken = world({
      start: async () => Promise.reject(refusal("REQUEST_FAILED", 502, "Bad Gateway")),
    })
    const first = await problemOf(createUpload({ file: picked() }, broken.ports).run(ignore))
    expect(first.message).toBe("Something went wrong. Please try again.")

    const gone = world({ start: async () => Promise.reject(new TypeError("Failed to fetch")) })
    const second = await problemOf(createUpload({ file: picked() }, gone.ports).run(ignore))
    expect(second.message).toBe("Could not reach the server. Check your connection and try again.")
  })

  test("an empty file is not even offered", async () => {
    const { calls, ports } = world()
    const problem = await problemOf(createUpload({ file: picked("") }, ports).run(ignore))
    expect(problem.message).toBe("This file is empty.")
    expect(problem.canRetry).toBe(false)
    expect(calls).toEqual([])
  })

  test("a file that was moved away after it was chosen is named as the reason", async () => {
    const moved = picked()
    moved.slice = () => {
      throw new DOMException("gone", "NotReadableError")
    }
    const { ports } = world({ send: async () => 0 })
    const problem = await problemOf(createUpload({ file: moved }, ports).run(ignore))
    expect(problem.message).toStartWith("This file can no longer be read.")
    expect(problem.canRetry).toBe(false)
  })

  test("an upload the server has dropped in the meantime starts over", async () => {
    const statuses = [500, 200]
    const { calls, ports } = world({
      send: async () => statuses.shift() ?? 500,
      renew: async () => Promise.reject(refusal("NOT_FOUND", 404)),
    })
    const upload = createUpload({ file: picked() }, ports)
    await problemOf(upload.run(ignore))
    calls.length = 0
    expect((await upload.run(ignore)).id).toBe("file-2")
    expect(calls).toEqual([
      "renew file-1",
      "start",
      "send https://storage/file-2/first",
      "confirm file-2",
    ])
  })

  test("canceled while sending: stops, and gives the room back", async () => {
    const { calls, ports } = world({
      send: (_link, _file, { signal }) =>
        new Promise((resolve) => signal.addEventListener("abort", () => resolve(0))),
    })
    const upload = createUpload({ file: picked() }, ports)
    const running = problemOf(upload.run(ignore))
    await Bun.sleep(0)
    expect(await upload.cancel()).toBeNull()
    await running
    expect(calls).toEqual(["start", "send https://storage/file-1/first", "cancel file-1"])
  })

  test("canceled while the server is still making room: waits for the id, and sends nothing", async () => {
    let answer: (started: StartedUpload) => void = ignore
    const { calls, ports } = world({ start: () => new Promise((resolve) => (answer = resolve)) })
    const upload = createUpload({ file: picked() }, ports)
    const running = problemOf(upload.run(ignore))
    await Bun.sleep(0)
    const canceled = upload.cancel()
    answer({ id: "late", upload: { url: "", method: "PUT", headers: {}, expiresAt: "" } })
    expect(await canceled).toBeNull()
    await running
    expect(calls).toEqual(["start", "cancel late"])
  })

  test("canceled too late: the file is there, so it is handed over", async () => {
    const { ports } = world({ cancel: async () => Promise.reject(refusal("UPLOAD_FINISHED")) })
    const upload = createUpload({ file: picked() }, ports)
    await upload.run(ignore)
    expect((await upload.cancel())?.id).toBe("file-1")
  })

  test("canceled before it began: nothing is asked and nothing is sent", async () => {
    const { calls, ports } = world()
    const upload = createUpload({ file: picked() }, ports)
    const running = problemOf(upload.run(ignore))
    expect(await upload.cancel()).toBeNull()
    await running
    expect(calls).toEqual([])
  })
})
