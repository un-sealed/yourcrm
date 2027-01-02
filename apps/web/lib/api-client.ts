import { publicApiUrl } from "./env"
import { isOffline } from "./offline"
import {
  handleRefusal,
  rememberSession,
  sessionOf,
  watchSession,
  workspaceHeaders,
} from "./page-session"
import { CURRENT_USER_PATH, handleUnauthorized } from "./session-expiry"

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly requestId?: string,
    /**
     * What the API adds for this kind of error: what is wrong per field (read it through
     * `fieldErrorOf()` in `lib/field-errors.ts`), or why Wax failed (through `problemOf()`).
     */
    readonly details?: unknown,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

/** What to show after a failed request. */
export type Problem = {
  message: string
  /**
   * What really went wrong with the AI provider. The API sends it to system
   * admins only, so whoever receives it may read it.
   */
  reason: string | null
}

/** `fallback` is for everything that is not an answer of our API, such as a broken connection. */
export function problemOf(error: unknown, fallback: string): Problem {
  if (!(error instanceof ApiError)) return { message: fallback, reason: null }
  const details = error.details as { reason?: unknown } | null | undefined
  const reason = typeof details?.reason === "string" ? details.reason.trim() : ""
  return { message: error.message, reason: reason === "" ? null : reason }
}

export type ApiOptions = {
  method?: string
  body?: unknown
  /** Session bearer token (Phase 1 auth). */
  token?: string
  signal?: AbortSignal
}

const SAFE_METHODS = new Set(["GET", "HEAD"])

/**
 * Typed API client pattern. All web <-> API traffic goes through here:
 * - the page's own origin unless the API is published elsewhere (`lib/env.ts`)
 * - `x-request-id` on every call (correlates with API logs/audit)
 * - `{ error }` responses throw as ApiError
 * - `apiFetch` unwraps `{ data }` envelopes; `apiFetchRaw` returns bare
 *   JSON for unenveloped endpoints (e.g. `/health`).
 * - a 401 on a member page means the session ended: see `session-expiry.ts`
 * - every call says which workspace the page was loaded for: see `page-session.ts`
 *
 * Offline writes: a mutating call (anything but GET/HEAD) made while
 * `navigator.onLine` is false is refused immediately, before it ever
 * reaches `fetch`, as `ApiError("OFFLINE", ...)`. This module chose
 * "refuse with a clear message" over "queue and replay" — queuing a CRM
 * write for later means either re-validating it against server state that
 * may have changed (a conflict-resolution engine the spec explicitly
 * scopes to P2 "offline/native", not this P0 pass) or risking a silent
 * stale write, which is the one thing this module is required not to do.
 * Refusing is the safe default: the caller sees the same ApiError path it
 * already handles for any other failed write (toast / inline error), the
 * user knows immediately nothing was saved, and no state can silently
 * diverge from the server. GET/HEAD reads are unaffected — they still hit
 * the network and fail with a normal network error if unreachable, same
 * as before this change.
 */
export async function apiFetchRaw<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const method = opts.method ?? "GET"
  if (!SAFE_METHODS.has(method) && isOffline()) {
    throw new ApiError(
      "OFFLINE",
      "You're offline, so this change wasn't saved. Reconnect and try again.",
      0,
    )
  }
  watchSession()
  const requestId = crypto.randomUUID()
  const res = await fetch(`${publicApiUrl()}${path}`, {
    // Auth is an httpOnly session cookie. On the page's own origin it is always sent; an
    // installation that publishes the API on another origin has to ask for it, or the cookie is
    // set at login and then never sent again.
    credentials: "include",
    method: opts.method ?? "GET",
    headers: {
      "content-type": "application/json",
      "x-request-id": requestId,
      ...workspaceHeaders(),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: opts.signal,
  })

  const requestIdHeader = res.headers.get("x-request-id") ?? requestId
  const json = (await res.json().catch(() => null)) as
    | T
    | { error: { code: string; message: string; details?: unknown } }
    | null

  if (res.status === 401) void handleUnauthorized(path)

  if (!res.ok || !json || (typeof json === "object" && "error" in json)) {
    const err =
      json && typeof json === "object" && "error" in json
        ? json.error
        : { code: "REQUEST_FAILED", message: res.statusText }
    handleRefusal(err.code)
    const details = "details" in err ? err.details : undefined
    throw new ApiError(err.code, err.message, res.status, requestIdHeader, details)
  }
  if (path === CURRENT_USER_PATH) rememberSession(sessionOf(json))
  return json as T
}

export async function apiFetch<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const envelope = await apiFetchRaw<{ data: T }>(path, opts)
  if (!envelope || typeof envelope !== "object" || !("data" in envelope)) {
    throw new ApiError("BAD_ENVELOPE", `Expected { data } envelope from ${path}`, 200)
  }
  return envelope.data
}

/** Answer of the web server's own `/health` (`app/health/route.ts`). */
export type HealthResponse = {
  status: "ok" | "degraded"
  checks: Record<string, { ok: boolean }>
}

export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const answer = await fetch("/health", { cache: "no-store", signal })
  if (!answer.ok) throw new ApiError("REQUEST_FAILED", answer.statusText, answer.status)
  return (await answer.json()) as HealthResponse
}

/**
 * Home dashboard aggregate (`GET /api/v1/overview`).
 *
 * One call rather than a fan-out of per-module list endpoints: the tiles,
 * both charts, the gauge and the recent-deals table all read from the same
 * snapshot, so they can never disagree with each other mid-render.
 *
 * `delta` is `number | null` on purpose — null means "no prior period to
 * compare against", which the UI renders as no delta chip rather than as a
 * flat 0%.
 */
export type OverviewKpi = {
  value: number
  delta: number | null
  currency?: string
}

export type OverviewResponse = {
  kpis: {
    openPipelineValue: OverviewKpi
    dealsWonThisMonth: OverviewKpi
    newContactsThisMonth: OverviewKpi
    activitiesThisWeek: OverviewKpi
  }
  trend: { date: string; created: number; won: number }[]
  activityByDay: { date: string; label: string; count: number }[]
  goal: { attained: number; wonValue: number; targetValue: number }
  recentDeals: {
    id: string
    name: string
    company: string | null
    amount: number | null
    currency: string
    stage: string
    updatedAt: string
  }[]
}

export function getOverview(signal?: AbortSignal): Promise<OverviewResponse> {
  return apiFetch<OverviewResponse>("/api/v1/overview", { signal })
}
