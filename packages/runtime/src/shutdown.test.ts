import { afterEach, describe, expect, jest, test } from "bun:test"
import { initObservability } from "@unsealed-crm/observability"
import { __resetShutdown, createShutdown, isShuttingDown } from "./shutdown"

function setup(options: { pending?: number; drainMs?: number; failing?: boolean } = {}) {
  const steps: string[] = []
  const server = {
    pendingRequests: options.pending ?? 0,
    stop: (force?: boolean) => void steps.push(force ? "stop(true)" : "stop"),
  }
  const shutdown = createShutdown({
    server,
    drainMs: options.drainMs ?? 1_000,
    close: {
      redis: async () => {
        steps.push("redis")
        if (options.failing) throw new Error("already gone")
      },
      database: async () => void steps.push("database"),
    },
    exit: (code) => void steps.push(`exit ${code}`),
  })
  return { steps, server, shutdown }
}

describe("runtime/shutdown", () => {
  afterEach(__resetShutdown)

  test("waits for running requests before it closes what they use", async () => {
    const { steps, server, shutdown } = setup({ pending: 1 })
    expect(isShuttingDown()).toBe(false)
    const done = shutdown("SIGTERM")
    expect(isShuttingDown()).toBe(true)
    await Bun.sleep(120)
    expect(steps).toEqual(["stop"])
    server.pendingRequests = 0
    await done
    expect(steps).toEqual(["stop", "stop(true)", "redis", "database", "exit 0"])
  })

  test("does not wait for ever", async () => {
    const { steps, shutdown } = setup({ pending: 1, drainMs: 60 })
    await shutdown("SIGTERM")
    expect(steps.at(-1)).toBe("exit 0")
  })

  test("a step that fails does not stop the others", async () => {
    const { steps, shutdown } = setup({ failing: true })
    await shutdown("uncaughtException", 1)
    expect(steps.slice(-2)).toEqual(["database", "exit 1"])
  })

  test("lets Postgres take its 5 seconds to give up on a slow query", async () => {
    const lines: string[] = []
    initObservability({ service: "api-test", write: (line) => void lines.push(line) })
    jest.useFakeTimers()
    try {
      const done = createShutdown({
        server: { pendingRequests: 0, stop: () => undefined },
        // As `closeDb()` does it: the driver starts its own 5 seconds a moment later.
        close: {
          database: async () => {
            await null
            await new Promise((resolve) => setTimeout(resolve, 5_000))
          },
        },
        exit: () => undefined,
      })("SIGTERM")
      await null
      jest.advanceTimersByTime(5_000)
      await done
    } finally {
      jest.useRealTimers()
      initObservability({ service: "api-test" })
    }
    expect(lines.map((line) => JSON.parse(line).msg)).toEqual([
      "shutdown_started",
      "shutdown_finished",
    ])
  })

  test("a second Ctrl-C exits at once, a second SIGTERM changes nothing", async () => {
    const { steps, server, shutdown } = setup({ pending: 1 })
    const done = shutdown("SIGTERM")
    await shutdown("SIGTERM")
    expect(steps).toEqual(["stop"])
    await shutdown("SIGINT")
    expect(steps).toEqual(["stop", "exit 130"])
    server.pendingRequests = 0
    await done
  })
})
