import type { WebhookTransportPort } from "./types"

/**
 * Default transport: one HTTPS POST, no cleverness.
 *
 * It lives beside the service rather than in `apps/*` because both the API
 * (manual replay) and the worker (queued delivery) need the same one, and
 * because the two behaviours below are SECURITY decisions, not transport
 * details — they belong with the guard that motivates them:
 *
 *  - `redirect: "manual"`. A 3xx is returned to the caller as a status
 *    code and classified as permanent. Following redirects would let a
 *    subscriber bounce a signed payload to `http://169.254.169.254/`,
 *    which the SSRF guard just refused — the guard vets the URL we chose,
 *    not one the subscriber chooses afterwards.
 *  - a hard timeout. Without it a subscriber that accepts a connection and
 *    never answers holds a worker slot indefinitely, which is a free
 *    denial of service against the whole queue.
 *
 * It uses the platform `fetch`, so it adds no dependency. A deployment
 * that needs address pinning (see the TOCTOU note in url-guard.ts) swaps
 * in its own `WebhookTransportPort` and uses `request.resolvedAddresses`;
 * nothing else changes.
 */
export function createFetchWebhookTransport(fetchImpl: typeof fetch = fetch): WebhookTransportPort {
  return async (request) => {
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "manual",
      signal: AbortSignal.timeout(request.timeoutMs),
    })
    return { statusCode: response.status, bodySnippet: await startOf(response) }
  }
}

/** What we are willing to store of an answer. */
const MAX_SNIPPET_LENGTH = 1_024

/**
 * Read only that much and then hang up: a subscriber must not be able to fill
 * our memory with an answer that never ends. One that breaks off is fine, the
 * status code has arrived and is what counts.
 */
async function startOf(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ""
  const decoder = new TextDecoder()
  let text = ""
  try {
    while (text.length < MAX_SNIPPET_LENGTH) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
  } catch {
    // Keep what we have.
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return text.slice(0, MAX_SNIPPET_LENGTH)
}
