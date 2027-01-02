import type { WebhookTransportPort, WebhookTransportRequest } from "./types"

/**
 * Default transport: one HTTPS POST, no cleverness.
 *
 * It lives beside the service rather than in `apps/*` because both the API
 * (manual replay) and the worker (queued delivery) need the same one, and
 * because the behaviours below are SECURITY decisions, not transport
 * details — they belong with the guard that motivates them:
 *
 *  - it connects to an address the SSRF guard has checked, not to the name.
 *    Otherwise `fetch` would ask DNS a second time, and whoever runs that
 *    DNS server could answer 169.254.169.254 to the second question.
 *  - `redirect: "manual"`. A 3xx is returned to the caller as a status
 *    code and classified as permanent. Following redirects would let a
 *    subscriber bounce a signed payload to `http://169.254.169.254/`,
 *    which the SSRF guard just refused — the guard vets the URL we chose,
 *    not one the subscriber chooses afterwards.
 *  - a hard timeout. Without it a subscriber that accepts a connection and
 *    never answers holds a worker slot indefinitely, which is a free
 *    denial of service against the whole queue.
 *
 * It uses the platform `fetch`, so it adds no dependency.
 */
export function createFetchWebhookTransport(fetchImpl: typeof fetch = fetch): WebhookTransportPort {
  return async (request) => {
    const { url, host, tls } = checkedAddress(request)
    const response = await fetchImpl(url, {
      method: request.method,
      headers: { ...request.headers, host },
      tls,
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

/**
 * The same request, addressed to one of the checked addresses. The `Host`
 * header and the name the certificate has to match stay those of the URL.
 *
 * Every attempt picks at random, so a server that is down does not make all
 * attempts fail. IPv4 first, because many servers have no way out over IPv6.
 */
function checkedAddress({ url, resolvedAddresses }: WebhookTransportRequest) {
  const target = new URL(url)
  const { host } = target
  const name = target.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "")
  const ipv4 = resolvedAddresses.filter((address) => !address.includes(":"))
  const usable = ipv4.length > 0 ? ipv4 : resolvedAddresses
  const address = usable[Math.floor(Math.random() * usable.length)]
  if (!address) throw new Error("no checked address to connect to")
  target.hostname = address.includes(":") ? `[${address}]` : address
  // A target that is an address itself has no name to send along.
  return { url: target.href, host, tls: address === name ? undefined : { serverName: name } }
}
