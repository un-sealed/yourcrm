import { sql } from "drizzle-orm"
import { Hono } from "hono"
import { createMiddleware } from "hono/factory"
import { getDb } from "@unsealed-crm/database"
import { logger } from "@unsealed-crm/observability"
import { StorageService, storageConfigFromEnv } from "@unsealed-crm/storage"
import { errorEnvelope } from "@unsealed-crm/validation"
import { getEnv } from "../env"
import type { AppEnv } from "../hono-env"
import { getRedis } from "../lib/redis"
import { isShuttingDown } from "../lib/shutdown"

/** Shown when no RELEASE_VERSION was set at build or deploy time. */
const API_VERSION = "0.1.0"

/** How long a single readiness check may take before it counts as failed. */
const READY_TIMEOUT_MS = 2_000

/** Queue names mirror `QueueNames` in apps/worker/src/queues.ts (source of truth). */
const KNOWN_QUEUES = [
  "unsealed-crm-default",
  "unsealed-crm-communications",
  "unsealed-crm-automation",
  "unsealed-crm-ai",
] as const

// ---------------------------------------------------------------------------
// Readiness: can this process do its job right now?
// ---------------------------------------------------------------------------

/** Each resolves when its dependency works and rejects when it does not. */
export type ReadinessProbes = Record<
  "database" | "redis" | "storage" | "worker",
  () => Promise<unknown>
>
type CheckName = keyof ReadinessProbes

/** Without these no request can be answered. The rest only degrades. */
const CRITICAL: ReadonlySet<CheckName> = new Set(["database", "redis"])

/** Written by the worker every few seconds (see docs/operations.md). */
const WORKER_HEARTBEAT_KEY = "unsealed-crm:worker:heartbeat"
const WORKER_STALE_MS = 60_000

/** Throws unless `raw` is a heartbeat from the last minute. */
export function assertFreshHeartbeat(raw: string | null, now = Date.now()): void {
  if (raw === null) throw new Error("no heartbeat")
  const { at } = JSON.parse(raw) as { at?: string | number }
  const ageMs = now - new Date(at ?? NaN).getTime()
  if (!(ageMs <= WORKER_STALE_MS)) throw new Error("heartbeat is stale")
}

function connectedRedis() {
  const redis = getRedis()
  if (!redis) throw new Error("not connected")
  return redis
}

/**
 * One client for every probe. Each client keeps its own connections open, so
 * a new one per probe would leave a connection behind every time.
 */
export function createStorageProbe(config = () => storageConfigFromEnv(getEnv())) {
  let storage: StorageService | undefined
  return () => (storage ??= new StorageService(config())).healthcheck(READY_TIMEOUT_MS)
}

const liveProbes: ReadinessProbes = {
  database: () => getDb().execute(sql`SELECT 1`),
  redis: async () => connectedRedis().ping(),
  storage: createStorageProbe(),
  worker: async () => assertFreshHeartbeat(await connectedRedis().get(WORKER_HEARTBEAT_KEY)),
}

async function withTimeout(ms: number, probe: () => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
  })
  await Promise.race([probe(), timeout]).finally(() => clearTimeout(timer))
}

export type Readiness = {
  status: "ok" | "degraded" | "unavailable"
  checks: Record<string, { ok: boolean }>
}

/**
 * Runs the probes for `/ready` and `/metrics`.
 *
 * Anyone can call `/ready`, so a burst of calls shares one round of probes,
 * and the answer only says WHAT is down. WHY goes to the log, once per change.
 */
export function createReadiness(probes: ReadinessProbes = liveProbes) {
  const shareForMs = 1_000
  const wasUp = new Map<string, boolean>()
  let latest: { at: number; result: Promise<Readiness> } | undefined

  async function check(name: CheckName): Promise<boolean> {
    const start = Date.now()
    let error: unknown
    const ok = await withTimeout(READY_TIMEOUT_MS, probes[name]).then(
      () => true,
      (err: unknown) => {
        error = err
        return false
      },
    )
    depGauges.set(`${name}_up`, ok ? 1 : 0)
    if (ok) depGauges.set(`${name}_latency_ms`, Date.now() - start)
    if (!ok && wasUp.get(name) !== false) logger.warn("dependency_down", { name, error })
    if (ok && wasUp.get(name) === false) logger.info("dependency_up", { name })
    wasUp.set(name, ok)
    return ok
  }

  async function runAll(): Promise<Readiness> {
    const names = Object.keys(probes) as CheckName[]
    const results = await Promise.all(names.map(check))
    const down = names.filter((_, i) => !results[i])
    return {
      status: down.some((name) => CRITICAL.has(name))
        ? "unavailable"
        : down.length > 0
          ? "degraded"
          : "ok",
      checks: Object.fromEntries(names.map((name, i) => [name, { ok: results[i] === true }])),
    }
  }

  return function readiness(): Promise<Readiness> {
    if (!latest || Date.now() - latest.at > shareForMs) {
      latest = { at: Date.now(), result: runAll() }
    }
    return latest.result
  }
}

/**
 * Best-effort queue depth read straight from the BullMQ Redis keys
 * (`bull:<queue>:wait` + `:active` list lengths). A failure leaves the last
 * known values: metrics must stay readable while Redis is down.
 */
async function updateQueueDepths(): Promise<void> {
  const redis = getRedis()
  if (!redis) return
  try {
    for (const queue of KNOWN_QUEUES) {
      const [wait, active] = await Promise.all([
        redis.llen(`bull:${queue}:wait`),
        redis.llen(`bull:${queue}:active`),
      ])
      queueGauges.set(queue, wait + active)
    }
  } catch {
    // Redis being down is already visible in `unsealed_crm_dependency_up`.
  }
}

// ---------------------------------------------------------------------------
// Metrics: small hand-rolled Prometheus registry (no new dependencies)
// ---------------------------------------------------------------------------

type RequestKey = `${string} ${string} ${number}`

/** `buckets[i]` counts requests that took at most `DURATION_BUCKETS_MS[i]`. */
type Durations = { buckets: number[]; sumMs: number; count: number }

const requestDurations = new Map<RequestKey, Durations>()
const depGauges = new Map<string, number>()
const queueGauges = new Map<string, number>()

const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000] as const
const PROCESS_START = Date.now()

/** Test helper: clear all recorded observations. */
export function resetMetrics(): void {
  requestDurations.clear()
  depGauges.clear()
  queueGauges.clear()
}

/** `METRICS_ENABLED=1|true` exposes /metrics. Default off: scrapers opt in, the internet opts out. */
export function isMetricsEnabled(): boolean {
  const raw = (process.env.METRICS_ENABLED ?? "").toLowerCase().trim()
  return raw === "1" || raw === "true" || raw === "yes"
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")
}

/** Render the registry in Prometheus text exposition format. */
export function renderMetrics(): string {
  const lines: string[] = []

  lines.push("# HELP unsealed_crm_http_requests_total Total HTTP requests by route and status.")
  lines.push("# TYPE unsealed_crm_http_requests_total counter")
  for (const [key, { count }] of [...requestDurations.entries()].sort()) {
    const sep1 = key.indexOf(" ")
    const sep2 = key.lastIndexOf(" ")
    const method = key.slice(0, sep1)
    const route = key.slice(sep1 + 1, sep2)
    const status = key.slice(sep2 + 1)
    lines.push(
      `unsealed_crm_http_requests_total{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${status}"} ${count}`,
    )
  }

  lines.push("# HELP unsealed_crm_http_request_duration_ms HTTP request duration in milliseconds.")
  lines.push("# TYPE unsealed_crm_http_request_duration_ms histogram")
  for (const [key, { buckets, sumMs, count }] of [...requestDurations.entries()].sort()) {
    const sep1 = key.indexOf(" ")
    const sep2 = key.lastIndexOf(" ")
    const method = key.slice(0, sep1)
    const route = key.slice(sep1 + 1, sep2)
    const status = key.slice(sep2 + 1)
    const labels = `method="${escapeLabel(method)}",route="${escapeLabel(route)}",status="${status}"`
    for (const [i, bucket] of DURATION_BUCKETS_MS.entries()) {
      lines.push(
        `unsealed_crm_http_request_duration_ms_bucket{${labels},le="${bucket}"} ${buckets[i]}`,
      )
    }
    lines.push(`unsealed_crm_http_request_duration_ms_bucket{${labels},le="+Inf"} ${count}`)
    lines.push(`unsealed_crm_http_request_duration_ms_sum{${labels}} ${sumMs}`)
    lines.push(`unsealed_crm_http_request_duration_ms_count{${labels}} ${count}`)
  }

  lines.push(
    "# HELP unsealed_crm_dependency_up Last readiness result per dependency (1 = ok, 0 = down).",
  )
  lines.push("# TYPE unsealed_crm_dependency_up gauge")
  for (const [name, value] of [...depGauges.entries()].sort()) {
    if (name.endsWith("_up")) {
      lines.push(`unsealed_crm_dependency_up{name="${escapeLabel(name.slice(0, -3))}"} ${value}`)
    }
  }
  lines.push("# HELP unsealed_crm_dependency_latency_ms Last readiness latency per dependency.")
  lines.push("# TYPE unsealed_crm_dependency_latency_ms gauge")
  for (const [name, value] of [...depGauges.entries()].sort()) {
    if (name.endsWith("_latency_ms")) {
      lines.push(
        `unsealed_crm_dependency_latency_ms{name="${escapeLabel(name.slice(0, -"_latency_ms".length))}"} ${value}`,
      )
    }
  }

  lines.push("# HELP unsealed_crm_queue_depth Best-effort BullMQ waiting+active jobs per queue.")
  lines.push("# TYPE unsealed_crm_queue_depth gauge")
  for (const [queue, depth] of [...queueGauges.entries()].sort()) {
    lines.push(`unsealed_crm_queue_depth{queue="${escapeLabel(queue)}"} ${depth}`)
  }

  lines.push("# HELP unsealed_crm_process_uptime_seconds Seconds since the API process started.")
  lines.push("# TYPE unsealed_crm_process_uptime_seconds gauge")
  lines.push(
    `unsealed_crm_process_uptime_seconds ${Math.floor((Date.now() - PROCESS_START) / 1000)}`,
  )

  lines.push("# HELP unsealed_crm_process_memory_bytes Resident/set memory of the API process.")
  lines.push("# TYPE unsealed_crm_process_memory_bytes gauge")
  const mem = process.memoryUsage()
  for (const [kind, bytes] of Object.entries(mem)) {
    lines.push(`unsealed_crm_process_memory_bytes{kind="${kind}"} ${bytes}`)
  }

  lines.push(
    "# HELP unsealed_crm_db_pool_max_connections Configured postgres pool size (see database client).",
  )
  lines.push("# TYPE unsealed_crm_db_pool_max_connections gauge")
  lines.push(`unsealed_crm_db_pool_max_connections ${process.env.DATABASE_POOL_MAX || 10}`)

  return `${lines.join("\n")}\n`
}

/**
 * Records request count + duration by route and status. Mounted globally in
 * app.ts; safe to leave on when /metrics is disabled, because memory is
 * bounded: a few numbers per method, route pattern and status.
 */
export function metricsMiddleware() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const start = Date.now()
    await next()
    const durationMs = Date.now() - start
    const key: RequestKey = `${c.req.method} ${c.req.routePath ?? c.req.path} ${c.res.status}`
    let durations = requestDurations.get(key)
    if (!durations) {
      durations = { buckets: DURATION_BUCKETS_MS.map(() => 0), sumMs: 0, count: 0 }
      requestDurations.set(key, durations)
    }
    for (const [i, bucket] of DURATION_BUCKETS_MS.entries()) {
      if (durationMs <= bucket) durations.buckets[i]! += 1
    }
    durations.sumMs += durationMs
    durations.count += 1
  })
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * GET /health — cheap liveness probe: the process is up and answering.
 * Touches NO dependency, so a database outage does not make an orchestrator
 * restart a process that is fine. The truth about dependencies is at /ready.
 */
export function healthRoutes() {
  const app = new Hono<AppEnv>()

  app.get("/", (c) =>
    c.json({
      status: "ok",
      version: getEnv().RELEASE_VERSION ?? API_VERSION,
      // The web status card lists whatever it finds here.
      checks: { api: { ok: true } },
      requestId: c.get("requestId"),
      time: new Date().toISOString(),
    }),
  )

  return app
}

/**
 * GET /ready — should this process get traffic?
 *
 * - 503 `shutting_down`: stopping, send requests elsewhere.
 * - 503 `unavailable`: Postgres or Redis does not answer.
 * - 200 `degraded`: file storage or the worker is down. Most of the product
 *   still works, so taking the API out as well would only make it worse.
 * - 200 `ok`
 */
export function readyRoutes(readiness = createReadiness()) {
  const app = new Hono<AppEnv>()

  app.get("/", async (c) => {
    const rest = { requestId: c.get("requestId"), time: new Date().toISOString() }
    if (isShuttingDown()) return c.json({ status: "shutting_down", checks: {}, ...rest }, 503)
    const { status, checks } = await readiness()
    return c.json({ status, checks, ...rest }, status === "unavailable" ? 503 : 200)
  })

  return app
}

/**
 * GET /metrics — Prometheus text exposition. Gated behind METRICS_ENABLED
 * (default off); disabled answers 404 so the endpoint is never public
 * by accident. See docs/operations.md.
 *
 * Dependencies are probed on every scrape, so their gauges are current even
 * when nothing else calls /ready.
 */
export function metricsRoutes(readiness = createReadiness()) {
  const app = new Hono<AppEnv>()

  app.get("/", async (c) => {
    if (!isMetricsEnabled()) {
      return c.json(
        errorEnvelope("NOT_FOUND", "No route for GET /metrics", c.get("requestId")),
        404,
      )
    }
    await Promise.all([readiness(), updateQueueDepths()])
    return c.text(renderMetrics(), 200, { "content-type": "text/plain; version=0.0.4" })
  })

  return app
}
