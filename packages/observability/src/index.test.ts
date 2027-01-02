import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { captureException, flushObservability, initObservability, logger } from "./index"
import { describeError } from "./scrub"
import { buildSentryEvent, parseSentryDsn, SentryClient, type SentryEvent } from "./sentry"

type Received = { path: string; headers: Headers; lines: Record<string, unknown>[] }

/** A stand-in for Sentry on this machine; `answer` decides how it behaves. */
const received: Received[] = []
let answer: () => Response | Promise<Response> = () => new Response("{}")
let server: ReturnType<typeof Bun.serve>
let dsn: string
const logs: Record<string, unknown>[] = []

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const text = await req.text()
      received.push({
        path: new URL(req.url).pathname,
        headers: req.headers,
        lines: text.split("\n").map((line) => JSON.parse(line)),
      })
      return answer()
    },
  })
  dsn = `http://publickey@127.0.0.1:${server.port}/42`
})
afterAll(() => server.stop(true))
afterEach(() => {
  received.length = 0
  logs.length = 0
  answer = () => new Response("{}")
})

function init(overrides: { sentryDsn?: string } = {}) {
  initObservability({
    service: "api",
    release: "1.2.3",
    environment: "production",
    write: (line) => logs.push(JSON.parse(line)),
    ...overrides,
  })
}

describe("observability/captureException", () => {
  test("logs the stack and the cause, and posts a Sentry envelope", async () => {
    init({ sentryDsn: dsn })
    const cause = Object.assign(new Error("terminating connection"), { code: "57P01" })
    captureException(new Error("Failed query", { cause }), {
      requestId: "req-1",
      route: "/people/:id",
      query: { limit: 5 },
    })
    expect(await flushObservability()).toBe(true)

    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      level: "error",
      msg: "unhandled_error",
      service: "api",
      release: "1.2.3",
      requestId: "req-1",
      err: { type: "Error", message: "Failed query" },
      causes: [{ message: "terminating connection", code: "57P01" }],
    })
    expect((logs[0]!.err as { frames: string }).frames).toContain("index.test.ts")

    expect(received).toHaveLength(1)
    const { path, headers, lines } = received[0]!
    expect(path).toBe("/api/42/envelope/")
    expect(headers.get("content-type")).toBe("application/x-sentry-envelope")
    expect(headers.get("x-sentry-auth")).toContain("sentry_key=publickey")
    const [envelope, item, event] = lines as [object, object, SentryEvent]
    expect(envelope).toMatchObject({ event_id: event.event_id })
    expect(item).toEqual({ type: "event" })
    expect(event.event_id).toMatch(/^[0-9a-f]{32}$/)
    expect(event).toMatchObject({
      level: "error",
      release: "1.2.3",
      environment: "production",
      tags: { service: "api", route: "/people/:id", requestId: "req-1" },
      extra: { query: { limit: 5 } },
    })
    // Sentry wants the root cause first and the newest stack frame last.
    const { values } = event.exception as {
      values: { value: string; stacktrace: { frames: { filename: string; in_app: boolean }[] } }[]
    }
    expect(values.map(({ value }) => value)).toEqual([
      "terminating connection (57P01)",
      "Failed query",
    ])
    expect(values[1]!.stacktrace.frames.at(-1)).toMatchObject({ in_app: true })
    expect(values[1]!.stacktrace.frames.at(-1)!.filename).toContain("index.test.ts")
  })

  test("nothing private is logged or sent", async () => {
    init({ sentryDsn: dsn })
    const error = new Error(
      'Failed query: insert into "users" ("email") values ($1)\nparams: ada@example.com,hunter2',
    )
    captureException(error, {
      email: "ada@example.com",
      authorization: "Bearer hunter2",
      url: "https://crm.example.com/reset?token=hunter2",
      note: "for ada@example.com",
    })
    await flushObservability()
    expect(received).toHaveLength(1)
    for (const output of [JSON.stringify(logs), JSON.stringify(received[0]!.lines)]) {
      expect(output).toContain("insert into")
      expect(output).not.toMatch(/ada@example|hunter2/)
    }
  })

  test("one error that keeps happening leaves room for the others", async () => {
    init({ sentryDsn: dsn })
    const fail = () => new Error("no connection")
    for (let i = 0; i < 70; i += 1) {
      captureException(fail(), { msg: "lookup_failed" })
      await flushObservability()
    }
    // Every one is in the log, only the first few are worth a report.
    expect(logs).toHaveLength(70)
    expect(received).toHaveLength(10)
    captureException(new TypeError("x is undefined"), { msg: "lookup_failed" })
    captureException(fail(), { msg: "send_failed" })
    captureException(fail(), { msg: "lookup_failed", route: "/people/:id" })
    await flushObservability()
    expect(received).toHaveLength(13)
  })

  test("reports from outside share one small allowance, whatever they call themselves", async () => {
    init({ sentryDsn: dsn })
    for (let i = 0; i < 70; i += 1) {
      const madeUp = Object.assign(new Error("made up"), {
        name: `Name${i}`,
        stack: `at f${i} (a:1:1)`,
      })
      captureException(madeUp, { msg: "client_error", untrusted: true })
      await flushObservability()
    }
    expect(received).toHaveLength(10)
    expect(logs[0]).not.toHaveProperty("untrusted")
    captureException(new Error("ours"))
    await flushObservability()
    expect(received).toHaveLength(11)
  })

  test("only logs when there is no DSN", async () => {
    init()
    captureException(new Error("quiet"), { msg: "job_failed", fatal: true })
    expect(await flushObservability()).toBe(true)
    expect(logs[0]).toMatchObject({ msg: "job_failed", fatal: true })
    expect(received).toHaveLength(0)
  })

  test("says so when the DSN is wrong, without printing it", () => {
    init({ sentryDsn: "https://topsecret@host/not-a-number" })
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ level: "warn", msg: "error_reports_disabled" })
    expect(JSON.stringify(logs)).not.toContain("topsecret")
  })

  test("a broken tracker is reported once and never reaches the caller", async () => {
    init({ sentryDsn: dsn })
    answer = () => new Response("no", { status: 500 })
    captureException(new Error("first"))
    await flushObservability()
    expect(logs.map(({ msg }) => msg)).toEqual(["unhandled_error", "error_report_failed"])
    expect(logs[1]).toMatchObject({ level: "warn", reason: "http_500" })
  })

  test("accepts anything that can be thrown", async () => {
    init({ sentryDsn: dsn })
    const unreadable = new Error("x")
    Object.defineProperty(unreadable, "message", {
      get() {
        throw new Error("no")
      },
    })
    const quiet = console.error
    console.error = () => undefined
    try {
      for (const thrown of ["text", undefined, null, 42, { a: 1 }, unreadable]) {
        expect(() => captureException(thrown)).not.toThrow()
      }
    } finally {
      console.error = quiet
    }
    await flushObservability()
    expect(received).toHaveLength(5)
  })

  test("the logger uses the same settings", () => {
    init()
    logger.info("started", { port: 4000 })
    expect(logs[0]).toMatchObject({ level: "info", msg: "started", service: "api", port: 4000 })
  })
})

describe("observability/SentryClient", () => {
  const event = () =>
    buildSentryEvent({
      errors: [{ type: "Error", message: "x" }],
      fatal: false,
      tags: {},
      extra: {},
    })
  const client = (options: ConstructorParameters<typeof SentryClient>[1] = {}) =>
    new SentryClient(parseSentryDsn(dsn)!, options)

  test("reads a DSN, with or without a path in front of the project", () => {
    expect(parseSentryDsn("https://k@o1.ingest.sentry.io/9")).toEqual({
      url: "https://o1.ingest.sentry.io/api/9/envelope/",
      publicKey: "k",
    })
    expect(parseSentryDsn("https://k@errors.example.com/glitchtip/9")?.url).toBe(
      "https://errors.example.com/glitchtip/api/9/envelope/",
    )
    for (const bad of ["", "nonsense", "https://host/9", "https://k@host/", "ftp://k@host/9"]) {
      expect(parseSentryDsn(bad)).toBeNull()
    }
  })

  test("gives up on a tracker that does not answer", async () => {
    answer = () => new Promise<Response>(() => undefined)
    const problems: string[] = []
    const slow = client({ timeoutMs: 80, onProblem: (reason) => problems.push(reason) })
    slow.send(event())
    expect(await slow.flush(10)).toBe(false)
    expect(await slow.flush(2_000)).toBe(true)
    expect(problems).toEqual(["TimeoutError"])
  })

  test("sends a limited number at once and per minute", async () => {
    const few = client({ maxInFlight: 2 })
    expect([1, 2, 3].map(() => few.send(event()))).toEqual([true, true, false])
    await few.flush(2_000)
    const quota = client({ maxPerMinute: 1 })
    expect(quota.send(event())).toBe(true)
    await quota.flush(2_000)
    expect(quota.send(event())).toBe(false)
  })

  test("pauses when the tracker asks for it", async () => {
    answer = () => new Response("slow down", { status: 429, headers: { "retry-after": "60" } })
    const paused = client()
    expect(paused.send(event())).toBe(true)
    await paused.flush(2_000)
    expect(paused.send(event())).toBe(false)
  })

  test("does not follow a redirect to another server", async () => {
    answer = () => Response.redirect(`http://127.0.0.1:${server.port}/elsewhere`, 307)
    const problems: string[] = []
    const strict = client({ onProblem: (reason) => problems.push(reason) })
    strict.send(event())
    await strict.flush(2_000)
    expect(received.map(({ path }) => path)).toEqual(["/api/42/envelope/"])
    expect(problems).toHaveLength(1)
  })
})

describe("observability: stacks from every browser", () => {
  const frame = (fn: string | undefined, lineno: number) => ({
    ...(fn ? { function: fn } : {}),
    filename: "https://crm.example.com/_next/a.js",
    lineno,
    colno: 7,
    in_app: true,
  })

  test.each([
    [
      "Chrome",
      "TypeError: x is undefined\n    at Deals (https://crm.example.com/_next/a.js:10:7)\n    at https://crm.example.com/_next/a.js:20:7",
    ],
    [
      "Firefox and Safari",
      "Deals@https://crm.example.com/_next/a.js:10:7\n@https://crm.example.com/_next/a.js:20:7\n[native code]",
    ],
  ])("%s", (_name, stack) => {
    const error = new TypeError("x is undefined")
    error.stack = stack
    const errors = describeError(error)
    expect(errors[0]!.frames).not.toContain("TypeError")
    const event = buildSentryEvent({ errors, fatal: false, tags: {}, extra: {} })
    // Oldest call first.
    expect(event.exception).toMatchObject({
      values: [{ stacktrace: { frames: [frame(undefined, 20), frame("Deals", 10)] } }],
    })
  })

  test("a hostile stack does not hold up the server", () => {
    const error = new Error("x")
    const started = performance.now()
    for (const unit of ["at a (", "a@", "at a:1:1 (", "a@b:1:1"]) {
      error.stack = `at ${unit.repeat(20_000 / unit.length)}`
      buildSentryEvent({ errors: describeError(error), fatal: false, tags: {}, extra: {} })
    }
    expect(performance.now() - started).toBeLessThan(500)
  })
})
