import { PEER_ADDRESS_HEADER } from "./client-address"

/**
 * Passes a browser's `/api/*` request on to the API and the answer back, unchanged.
 *
 * Browsers always call the page's own origin. Behind a reverse proxy that routes `/api/*` itself
 * this code never runs; it serves the setups without one (local development, a single
 * container). `next.config` rewrites cannot do this job: their target is fixed at build time,
 * they give up after 30 seconds and an unreachable API becomes a bare "Internal Server Error".
 */

/** Meaningful for one connection only, so they must not travel further (RFC 9110, 7.6.1). */
const CONNECTION_HEADERS = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]

export type ForwardOptions = {
  apiUrl: string
  /** Replaces any `X-Forwarded-For` the visitor sent. */
  clientAddress: string | undefined
  fetch?: (url: URL, init: RequestInit) => Promise<Response>
}

export async function forwardToApi(request: Request, options: ForwardOptions): Promise<Response> {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID()
  const incoming = new URL(request.url)
  const target = new URL(options.apiUrl)
  target.pathname = incoming.pathname
  target.search = incoming.search

  // `/api/%2e%2e/metrics` is a legal address that resolves to `/metrics`. Only the public part
  // of the API may be reached through here.
  if (!target.pathname.startsWith("/api/")) {
    return errorResponse(404, "NOT_FOUND", "There is nothing at this address.", requestId)
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: requestHeaders(request.headers, options.clientAddress, requestId),
    // A redirect (for example to a signed download link) is for the browser to follow.
    redirect: "manual",
    cache: "no-store",
    signal: request.signal,
    // Stream uploads through instead of holding them in memory.
    ...(hasBody ? { body: request.body, duplex: "half" } : {}),
  }

  let answer: Response
  try {
    answer = await (options.fetch ?? fetch)(target, init)
  } catch (error) {
    // The visitor left; nobody is waiting for an answer.
    if (request.signal.aborted) return new Response(null, { status: 499 })
    console.error(
      JSON.stringify({
        level: "error",
        msg: "api_unreachable",
        method: request.method,
        path: target.pathname,
        requestId,
        cause: failureCode(error),
      }),
    )
    return errorResponse(
      502,
      "API_UNREACHABLE",
      "We can't reach Unsealed CRM right now. Try again in a moment.",
      requestId,
    )
  }

  return new Response(answer.body, {
    status: answer.status,
    statusText: answer.statusText,
    headers: responseHeaders(answer.headers),
  })
}

function requestHeaders(
  source: Headers,
  clientAddress: string | undefined,
  requestId: string,
): Headers {
  const headers = withoutConnectionHeaders(source)
  headers.delete("host")
  // Answered by this server already; the API must not be asked a second time.
  headers.delete("expect")
  headers.delete(PEER_ADDRESS_HEADER)
  // This server compresses for the browser. Doing it twice only costs time.
  headers.set("accept-encoding", "identity")
  headers.set("x-request-id", requestId)
  if (clientAddress) headers.set("x-forwarded-for", clientAddress)
  else headers.delete("x-forwarded-for")
  return headers
}

function responseHeaders(source: Headers): Headers {
  const headers = withoutConnectionHeaders(source)
  // `fetch` has already unpacked a compressed body, so both would now be wrong.
  if (headers.has("content-encoding")) {
    headers.delete("content-encoding")
    headers.delete("content-length")
  }
  return headers
}

function withoutConnectionHeaders(source: Headers): Headers {
  const headers = new Headers(source)
  const named = (source.get("connection") ?? "").split(",").map((name) => name.trim())
  for (const name of [...CONNECTION_HEADERS, ...named]) {
    if (name) headers.delete(name)
  }
  return headers
}

/** The same `{ error }` envelope the API answers with, so callers need one code path. */
function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
): Response {
  return Response.json(
    { error: { code, message, requestId } },
    { status, headers: { "cache-control": "no-store", "x-request-id": requestId } },
  )
}

function failureCode(error: unknown): string {
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined
  if (typeof cause?.code === "string") return cause.code
  return error instanceof Error ? error.name : "unknown"
}
