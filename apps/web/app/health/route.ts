import { getWebSettings } from "@/lib/server/settings"

const API_CHECK_TIMEOUT_MS = 2_000

/**
 * `GET /health`: is the web server up, and can it reach the API? Answers 200 in both cases.
 * Restarting the web server does not help when only the API is down, so a container health check
 * must not fail because of it.
 */
export async function GET(): Promise<Response> {
  const api = await reachesApi()
  return Response.json(
    { status: api ? "ok" : "degraded", checks: { web: { ok: true }, api: { ok: api } } },
    { headers: { "cache-control": "no-store" } },
  )
}

async function reachesApi(): Promise<boolean> {
  try {
    const answer = await fetch(`${getWebSettings().API_URL}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(API_CHECK_TIMEOUT_MS),
    })
    return answer.ok
  } catch {
    return false
  }
}
