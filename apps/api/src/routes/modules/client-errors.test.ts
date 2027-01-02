import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  captureException,
  flushObservability,
  initObservability,
} from "@unsealed-crm/observability"
import { createApp } from "../../app"
import { RATE_LIMITS } from "../../lib/rate-limit"

const PATH = "/api/v1/client-errors"

describe("api/modules/client-errors", () => {
  let lines: string[] = []
  const logged = () =>
    lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.msg === "client_error")

  beforeEach(() => {
    lines = []
    initObservability({ service: "api-test", write: (line) => void lines.push(line) })
  })
  afterEach(() => initObservability({ service: "api-test" }))

  const report = (app: ReturnType<typeof createApp>, body: unknown) =>
    app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })

  test("a signed-out visitor can report a crash", async () => {
    const res = await report(createApp(), {
      name: "TypeError",
      message: "x is undefined",
      stack: "TypeError: x is undefined\n    at Page (https://app.example.com/_next/a.js:1:2)",
      path: "/deals",
      release: "web-1",
    })
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ data: { received: true } })
    const [line] = logged()
    expect(line).toMatchObject({
      level: "error",
      source: "web",
      path: "/deals",
      webRelease: "web-1",
    })
    expect(line?.err).toMatchObject({ type: "TypeError", message: "x is undefined" })
  })

  test("the address of the page is cut to its path, and texts are scrubbed", async () => {
    await report(createApp(), {
      message: "Could not invite ada@example.com",
      path: "https://app.example.com/reset-password?token=abc123#top",
    })
    const text = JSON.stringify(logged())
    expect(logged()[0]?.path).toBe("/reset-password")
    for (const secret of ["ada@example.com", "abc123"]) expect(text).not.toContain(secret)
  })

  test.each([
    ["no message", { name: "Error" }, 400],
    ["a blank message", { message: "  " }, 400],
    ["a message that is too long", { message: "a".repeat(4_001) }, 400],
    ["more than 32 KB", { message: "a", stack: "a".repeat(33 * 1024) }, 413],
  ])("%s is refused", async (_name, body, status) => {
    const text = JSON.stringify(body)
    const res = await createApp().request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(text.length) },
      body: text,
    })
    expect(res.status).toBe(status)
    expect(logged()).toEqual([])
  })

  test("made-up reports do not keep our own errors from the error tracker", async () => {
    const titles: string[] = []
    const tracker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const event = JSON.parse((await req.text()).split("\n")[2] ?? "{}")
        titles.push(event.exception.values[0].type)
        return new Response("{}")
      },
    })
    try {
      initObservability({
        service: "api-test",
        write: () => undefined,
        sentryDsn: `http://key@127.0.0.1:${tracker.port}/1`,
      })
      const app = createApp()
      for (let i = 0; i < 30; i += 1) {
        expect((await report(app, { name: `Fake${i}`, message: "x" })).status).toBe(202)
        await flushObservability()
      }
      captureException(new RangeError("ours"))
      await flushObservability()
      expect(titles).toContain("RangeError")
      expect(titles.length).toBeLessThanOrEqual(11)
    } finally {
      await tracker.stop(true)
    }
  })

  test("one visitor cannot flood it", async () => {
    const app = createApp()
    for (let i = 0; i < RATE_LIMITS.clientErrorIp.maxAttempts; i++) {
      expect((await report(app, { message: "boom" })).status).toBe(202)
    }
    const res = await report(app, { message: "boom" })
    expect(res.status).toBe(429)
    expect(Number(res.headers.get("retry-after"))).toBeWithin(1, 61)
  })
})
