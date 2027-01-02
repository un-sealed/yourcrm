import { describe, expect, test } from "bun:test"
import type { StoredFile } from "./types"
import { UploadError, type Upload, type UploadProgress, type UploadSource } from "./upload-client"
import { createUploadQueue } from "./upload-queue"

/** Uploads that go on only when the test says so. */
function stage(atOnce = 3) {
  const running = new Map<
    string,
    {
      report: (progress: UploadProgress) => void
      finish: () => void
      fail: (error: unknown) => void
    }
  >()
  const late = new Set<string>()
  const create = ({ file }: UploadSource): Upload => ({
    run: (report) =>
      new Promise((resolve, reject) => {
        running.set(file.name, {
          report,
          finish: () => resolve({ id: file.name, fileName: file.name } as StoredFile),
          fail: reject,
        })
      }),
    cancel: async () =>
      late.has(file.name) ? ({ id: file.name, fileName: file.name } as StoredFile) : null,
  })
  const queue = createUploadQueue(create, atOnce)
  const add = (...names: string[]) =>
    queue.add(
      "here",
      names.map((name) => ({ file: new File(["12345"], name) })),
    )
  const states = () => queue.items().map((item) => `${item.fileName} ${item.state}`)
  const idOf = (name: string) => queue.items().find((item) => item.fileName === name)?.id ?? ""
  const act = async (run: () => unknown) => {
    await run()
    await Bun.sleep(0)
  }
  return { queue, add, states, idOf, running, late, act }
}

describe("web/upload queue", () => {
  test("runs a few at a time, and the next one when there is room", async () => {
    const { add, states, running, act } = stage(2)
    add("a", "b", "c")
    expect(states()).toEqual(["a uploading", "b uploading", "c waiting"])
    await act(() => running.get("a")?.finish())
    expect(states()).toEqual(["a done", "b uploading", "c uploading"])
  })

  test("one that fails keeps its reason, and does not hold up the others", async () => {
    const { queue, add, states, running, act, idOf } = stage(1)
    add("a", "b")
    await act(() => running.get("a")?.fail(new UploadError("Too large.", false)))
    expect(states()).toEqual(["a failed", "b uploading"])
    expect(queue.items()[0]).toMatchObject({ problem: "Too large.", canRetry: false })

    await act(() => running.get("b")?.fail(new Error("a bug of ours")))
    expect(queue.items()[1]).toMatchObject({
      problem: "Something went wrong. Please try again.",
      canRetry: true,
    })
    queue.retry(idOf("b"))
    expect(states()).toEqual(["a failed", "b uploading"])
    expect(queue.items()[1]?.problem).toBeNull()
  })

  test("says how far each one is", async () => {
    const { queue, add, running } = stage()
    add("a")
    running.get("a")?.report({ phase: "uploading", sentBytes: 3 })
    expect(queue.items()[0]).toMatchObject({ state: "uploading", sentBytes: 3, sizeBytes: 5 })
    running.get("a")?.report({ phase: "checking", sentBytes: 5 })
    expect(queue.items()[0]?.state).toBe("checking")
  })

  test("a canceled one disappears and makes room at once", async () => {
    const { queue, add, states, running, idOf } = stage(1)
    add("a", "b")
    const canceling = queue.cancel(idOf("a"))
    expect(states()).toEqual(["a canceled", "b uploading"])
    running.get("a")?.report({ phase: "uploading", sentBytes: 4 })
    running.get("a")?.fail(new UploadError("The upload was canceled.", false))
    await canceling
    expect(states()).toEqual(["b uploading"])
  })

  test("a canceled one that had already arrived is handed over like any other", async () => {
    const { queue, add, late, idOf } = stage()
    late.add("a")
    add("a")
    await queue.cancel(idOf("a"))
    expect(queue.takeDone("here").map((file) => file.id)).toEqual(["a"])
    expect(queue.items()).toEqual([])
  })

  test("what has arrived is handed over once, and only where it was started", async () => {
    const { queue, add, running, act } = stage()
    add("a")
    await act(() => running.get("a")?.finish())
    expect(queue.takeDone("elsewhere")).toEqual([])
    expect(queue.takeDone("here").map((file) => file.id)).toEqual(["a"])
    expect(queue.takeDone("here")).toEqual([])
  })

  test("is busy only while something is on its way", async () => {
    const { queue, add, running, act } = stage()
    expect(queue.isBusy()).toBe(false)
    add("a")
    expect(queue.isBusy()).toBe(true)
    await act(() => running.get("a")?.fail(new UploadError("No.", true)))
    expect(queue.isBusy()).toBe(false)
  })
})
