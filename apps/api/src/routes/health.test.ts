import { afterEach, describe, expect, test } from "bun:test"
import { createApp } from "../app"
import { __resetShutdown, createShutdown } from "@unsealed-crm/runtime/src/shutdown"
import {
  assertFreshHeartbeat,
  createStorageProbe,
  resetMetrics,
  type ReadinessProbes,
} from "./health"

const env = process.env

const up = () => Promise.resolve()
const down = () => Promise.reject(new Error("connect ECONNREFUSED postgres://crm:hunter2@db:5432"))
const allUp: ReadinessProbes = { database: up, redis: up, storage: up, worker: up }
const appWith = (probes: Partial<ReadinessProbes> = {}) =>
  createApp({ readinessProbes: { ...allUp, ...probes } })

type ReadyBody = { status: string; checks: Record<string, { ok: boolean }> }

describe("GET /health", () => {
  test("says the process is up and asks no dependency", async () => {
    const res = await appWith({ database: down, redis: down }).request("/health")
    expect(res.status).toBe(200)
    // The landing page of the web app reads exactly these three.
    const body = (await res.json()) as { status: string; version: string; checks: unknown }
    expect(body.status).toBe("ok")
    expect(body.version).toBeTruthy()
    expect(body.checks).toEqual({ api: { ok: true } })
  })
})

describe("GET /ready", () => {
  afterEach(__resetShutdown)

  test.each([
    ["everything works", {}, 200, "ok"],
    ["file storage is down", { storage: down }, 200, "degraded"],
    ["the worker is down", { worker: down }, 200, "degraded"],
    ["Postgres is down", { database: down }, 503, "unavailable"],
    ["Redis is down", { redis: down }, 503, "unavailable"],
  ] as [string, Partial<ReadinessProbes>, number, string][])(
    "%s",
    async (_name, probes, code, status) => {
      const res = await appWith(probes).request("/ready")
      expect(res.status).toBe(code)
      const body = (await res.json()) as ReadyBody
      expect(body.status).toBe(status)
      for (const name of ["database", "redis", "storage", "worker"]) {
        expect(body.checks[name]).toEqual({ ok: !(name in probes) })
      }
    },
  )

  test("anyone can read it, so it does not say why something is down", async () => {
    const res = await appWith({ database: down }).request("/ready")
    expect(Object.keys((await res.json()) as object).sort()).toEqual([
      "checks",
      "requestId",
      "status",
      "time",
    ])
  })

  test("a dependency that never answers counts as down", async () => {
    const res = await appWith({ database: () => new Promise(() => {}) }).request("/ready")
    expect(res.status).toBe(503)
  })

  test("asking the storage server again reuses the connection", async () => {
    let connections = 0
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: () => void (connections += 1),
        data: (socket) => void socket.write("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n"),
      },
    })
    try {
      const probe = createStorageProbe(() => ({
        endpoint: `http://127.0.0.1:${server.port}`,
        region: "us-east-1",
        bucket: "files",
        accessKey: "test",
        secretKey: "test-secret",
        forcePathStyle: true,
      }))
      for (let i = 0; i < 3; i += 1) await probe()
      expect(connections).toBe(1)
    } finally {
      server.stop(true)
    }
  })

  test("a burst of calls shares one round of probes", async () => {
    let asked = 0
    const database = async () => void (asked += 1)
    const app = appWith({ database })
    await Promise.all(Array.from({ length: 20 }, () => app.request("/ready")))
    expect(asked).toBe(1)
  })

  test("a process that is stopping asks for no more traffic", async () => {
    await createShutdown({
      server: { pendingRequests: 0, stop: () => undefined },
      close: {},
      exit: () => undefined,
    })("SIGTERM")
    const app = appWith()
    const res = await app.request("/ready")
    expect(res.status).toBe(503)
    expect(((await res.json()) as ReadyBody).status).toBe("shutting_down")
    expect((await app.request("/health")).status).toBe(200)
  })

  test("the worker's heartbeat may be a minute old", () => {
    const now = Date.parse("2027-01-02T12:00:00Z")
    const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000)
    const check = (raw: string | null) => () => assertFreshHeartbeat(raw, now)
    expect(check(JSON.stringify({ at: at(5).toISOString() }))).not.toThrow()
    expect(check(JSON.stringify({ at: at(59).getTime() }))).not.toThrow()
    expect(check(JSON.stringify({ at: at(61).toISOString() }))).toThrow("stale")
    expect(check(null)).toThrow("no heartbeat")
    for (const raw of ["{}", '{"at":"soon"}', "not json"]) expect(check(raw)).toThrow()
  })
})

describe("GET /metrics", () => {
  afterEach(() => {
    resetMetrics()
    delete env.METRICS_ENABLED
  })

  test("is 404 unless METRICS_ENABLED", async () => {
    const res = await appWith().request("/metrics")
    expect(res.status).toBe(404)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("NOT_FOUND")
  })

  test("renders Prometheus text, with the dependencies as they are now", async () => {
    env.METRICS_ENABLED = "1"
    const app = appWith({ storage: down })
    await app.request("/health")
    const res = await app.request("/metrics")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("text/plain")
    const text = await res.text()
    expect(text).toContain("unsealed_crm_http_requests_total")
    expect(text).toContain("unsealed_crm_process_uptime_seconds")
    expect(text).toContain('unsealed_crm_dependency_up{name="database"} 1')
    expect(text).toContain('unsealed_crm_dependency_up{name="storage"} 0')
  })

  test("counts requests by route and status", async () => {
    env.METRICS_ENABLED = "true"
    const app = appWith()
    await app.request("/api/v1/ping")
    await app.request("/nope")
    const text = await (await app.request("/metrics")).text()
    expect(text).toMatch(/unsealed_crm_http_requests_total\{[^}]*route="\/api\/v1\/ping"[^}]*\} 1/)
    expect(text).toMatch(/unsealed_crm_http_requests_total\{[^}]*status="404"[^}]*\} 1/)
  })

  test("the duration histogram keeps counting, and its buckets add up", async () => {
    env.METRICS_ENABLED = "true"
    const app = appWith()
    // It used to keep 1,024 samples per route and then never move again.
    for (let i = 0; i < 1_500; i++) await app.request("/health")
    const text = await (await app.request("/metrics")).text()
    const bucket = (le: string) =>
      Number(new RegExp(`_bucket\\{[^}]*route="/health"[^}]*le="${le}"\\} (\\d+)`).exec(text)?.[1])
    expect(bucket("\\+Inf")).toBe(1_500)
    expect(bucket("5000")).toBe(1_500)
    expect(bucket("5")).toBeLessThanOrEqual(bucket("10"))
  })
})
