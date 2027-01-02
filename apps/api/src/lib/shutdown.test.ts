import { afterEach, describe, expect, test } from "bun:test"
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

describe("api/lib/shutdown", () => {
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
