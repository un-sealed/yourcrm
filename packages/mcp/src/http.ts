import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { createMcpServer, type McpServerDeps } from "./server"

/**
 * The server over Streamable HTTP, without sessions.
 *
 * Every request stands on its own: it gets a fresh server, is answered and
 * forgotten. So it does not matter which of several API processes a load
 * balancer picks, a restart loses nothing, and a revoked key is refused on the
 * very next call. The price is that the server cannot start a conversation by
 * itself, and nothing here needs to.
 *
 * Who is calling, from which website and how often is checked by the host
 * before a request gets here (`apps/api/src/routes/mcp.ts`).
 */

export type McpHttpOptions = McpServerDeps & { maxBodyBytes: number }

export async function handleMcpRequest(
  request: Request,
  options: McpHttpOptions,
): Promise<Response> {
  // GET would open a stream for messages the server starts, DELETE would end a
  // session. There are neither, and 405 is how the protocol says so.
  if (request.method !== "POST") {
    return mcpErrorResponse(405, "This address answers POST requests from AI assistants only.", {
      headers: { allow: "POST" },
    })
  }

  const answer = preferredAnswer(request.headers.get("accept"))
  if (answer === null) {
    return mcpErrorResponse(
      406,
      "The Accept header has to allow application/json or text/event-stream.",
    )
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: answer === "json",
    maxRequestBodySize: options.maxBodyBytes,
  })
  await createMcpServer(options).connect(transport)
  return transport.handleRequest(acceptingBoth(request))
}

/**
 * The transport insists that clients accept both kinds of answer, as the
 * protocol asks them to. Some accept one, and we know which one they get.
 */
function acceptingBoth(request: Request): Request {
  const headers = new Headers(request.headers)
  headers.set("accept", "application/json, text/event-stream")
  return new Request(request, { headers })
}

/**
 * JSON unless the client likes an event stream better. One plain answer passes
 * through every proxy, and no call here reports progress.
 */
export function preferredAnswer(accept: string | null): "json" | "stream" | null {
  if (accept === null || accept.trim() === "") return "json"
  const json = qualityOf(accept, "application/json")
  const stream = qualityOf(accept, "text/event-stream")
  if (json === 0 && stream === 0) return null
  return stream > json ? "stream" : "json"
}

/** How much a client wants a media type, 0 to 1. The most exact entry counts (RFC 9110, 12.5.1). */
function qualityOf(accept: string, type: string): number {
  const ranges = [type, `${type.split("/")[0]}/*`, "*/*"]
  let best = { rank: ranges.length, quality: 0 }
  for (const entry of accept.toLowerCase().split(",")) {
    const [range, ...parameters] = entry.split(";").map((part) => part.trim())
    const rank = ranges.indexOf(range ?? "")
    if (rank === -1 || rank >= best.rank) continue
    const given = parameters.find((part) => part.startsWith("q="))
    const quality = given === undefined ? 1 : Number(given.slice(2))
    best = { rank, quality: Number.isFinite(quality) ? quality : 0 }
  }
  return best.quality
}

/**
 * A refusal of the whole request. JSON-RPC without an id, which is what clients
 * of this protocol can read.
 */
export function mcpErrorResponse(
  status: number,
  message: string,
  { headers, data }: { headers?: Record<string, string>; data?: Record<string, unknown> } = {},
): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message, ...(data ? { data } : {}) }, id: null },
    { status, headers },
  )
}
