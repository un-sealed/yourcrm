import { createServer, type IncomingMessage, type ServerResponse } from "node:http"

/**
 * A stand-in for api.resend.com that holds callers to the documented rules:
 * bearer key, User-Agent, required fields, tag characters, a verified sender
 * domain, and idempotency keys that refuse a changed body. The real service
 * is never contacted by a test.
 */
export type FakeResendOptions = {
  /** Keys it accepts. Default: `re_full` may do everything, `re_sending` only send. */
  keys?: Record<string, "full" | "sending">
  domains?: Array<{ name: string; status: string; sending?: boolean }>
  /** Received emails by id, as `GET /emails/receiving/:id` returns them. */
  received?: Record<string, unknown>
  /** Their files, by the id of the email. */
  receivedFiles?: Record<
    string,
    Array<{
      id: string
      content: Uint8Array
      announced?: number
      broken?: boolean
      /** The download begins when this is done. */
      wait?: () => Promise<unknown>
    }>
  >
}

export type FakeResendServer = {
  baseUrl: string
  /** Emails accepted, without repeats of the same idempotency key. */
  emails: Array<{ id: string; body: Record<string, unknown>; idempotencyKey: string | null }>
  requests: Array<{ method: string; path: string; headers: Record<string, string> }>
  /** Answer the next request with this instead. Repeats while `times` lasts. */
  failNext(failure: {
    status: number
    name?: string
    message?: string
    headers?: Record<string, string>
    times?: number
  }): void
  /** Accept the connection and never answer. */
  stall: boolean
  close(): Promise<void>
}

const TAG = /^[A-Za-z0-9_-]{1,256}$/
const ADDRESS = /^(?:[^<>]*<[^<>\s@]+@[^<>\s@]+>|[^<>\s@]+@[^<>\s@]+)$/

export async function startFakeResendServer(
  options: FakeResendOptions = {},
): Promise<FakeResendServer> {
  const keys = options.keys ?? { re_full: "full", re_sending: "sending" }
  const domains = options.domains ?? [{ name: "example.test", status: "verified" }]
  const answered = new Map<string, { body: string; id: string }>()
  const failures: Array<Parameters<FakeResendServer["failNext"]>[0]> = []

  const state: FakeResendServer = {
    baseUrl: "",
    emails: [],
    requests: [],
    failNext: (failure) => {
      for (let i = 0; i < (failure.times ?? 1); i += 1) failures.push(failure)
    },
    stall: false,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }

  const server = createServer((request, response) => {
    void handle(request, response)
  })

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks).toString("utf8")
    const url = new URL(request.url ?? "/", "http://fake.test")
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
    )
    state.requests.push({ method: request.method ?? "", path: url.pathname + url.search, headers })
    if (state.stall) return

    const reply = (status: number, json: unknown, extra: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...extra })
      response.end(typeof json === "string" ? json : JSON.stringify(json))
    }
    const refuse = (status: number, name: string, message: string) =>
      reply(status, { statusCode: status, name, message })

    const failure = failures.shift()
    if (failure) {
      if (!failure.name) return reply(failure.status, "<html>not json</html>", failure.headers)
      return reply(
        failure.status,
        { statusCode: failure.status, name: failure.name, message: failure.message ?? "" },
        failure.headers,
      )
    }
    if (!headers["user-agent"]) return refuse(403, "forbidden", "error code: 1010")
    // The link is signed, so this one works without a key.
    const wanted = /^\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname)
    if (wanted) {
      const file = options.receivedFiles?.[wanted[1] ?? ""]?.find((f) => f.id === wanted[2])
      if (!file || file.broken) return refuse(404, "not_found", "Not found")
      await file.wait?.()
      response.writeHead(200, { "content-type": "application/octet-stream" })
      response.end(file.content)
      return
    }
    const key = headers.authorization?.replace(/^Bearer /, "") ?? ""
    const access = keys[key]
    if (!key) return refuse(401, "missing_api_key", "Missing API Key")
    if (!access) return refuse(401, "validation_error", "API key is invalid")

    if (request.method === "POST" && url.pathname === "/emails") {
      const idempotencyKey = headers["idempotency-key"] ?? null
      const seen = idempotencyKey ? answered.get(idempotencyKey) : undefined
      if (seen) {
        return seen.body === body
          ? reply(200, { id: seen.id })
          : refuse(409, "invalid_idempotent_request", "This key was used with another body")
      }
      const email = JSON.parse(body) as Record<string, unknown>
      const problem = problemWith(email, domains)
      if (problem) return refuse(...problem)
      const id = crypto.randomUUID()
      if (idempotencyKey) answered.set(idempotencyKey, { body, id })
      state.emails.push({ id, body: email, idempotencyKey })
      return reply(200, { id })
    }

    if (access !== "full") {
      return refuse(401, "restricted_api_key", "This API key is restricted to only send emails")
    }
    if (url.pathname === "/domains") {
      const limit = Number(url.searchParams.get("limit") ?? 20)
      const start = Number(url.searchParams.get("after") ?? -1) + 1
      const page = domains.slice(start, start + limit)
      return reply(200, {
        object: "list",
        has_more: start + limit < domains.length,
        data: page.map((domain, index) => ({
          id: String(start + index),
          name: domain.name,
          status: domain.status,
          capabilities: {
            sending: domain.sending === false ? "disabled" : "enabled",
            receiving: "disabled",
          },
        })),
      })
    }
    const withFiles = /^\/emails\/receiving\/([^/]+)\/attachments$/.exec(url.pathname)?.[1]
    if (withFiles) {
      const files = options.receivedFiles?.[withFiles] ?? []
      return reply(200, {
        object: "list",
        has_more: false,
        data: files.map(({ id, content, announced }) => ({
          id,
          size: announced ?? content.byteLength,
          download_url: `${state.baseUrl}/download/${withFiles}/${id}?signature=sig`,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        })),
      })
    }
    const received = /^\/emails\/receiving\/(.+)$/.exec(url.pathname)?.[1]
    if (received && options.received?.[received]) return reply(200, options.received[received])
    return refuse(404, "not_found", "Not found")
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const address = server.address()
  state.baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
  return state
}

function problemWith(
  email: Record<string, unknown>,
  domains: NonNullable<FakeResendOptions["domains"]>,
): [number, string, string] | null {
  const { from, to, subject } = email
  if (typeof from !== "string" || !Array.isArray(to) || typeof subject !== "string") {
    return [422, "missing_required_field", "Missing `from`, `to` or `subject` field"]
  }
  const lists = [to, email.cc ?? [], email.bcc ?? []].flat()
  if (
    to.length === 0 ||
    to.length > 50 ||
    ![from, ...lists].every((a) => ADDRESS.test(String(a)))
  ) {
    return [422, "validation_error", "Invalid `to` field"]
  }
  for (const tag of (email.tags ?? []) as Array<Record<string, string>>) {
    if (!TAG.test(tag.name ?? "") || !TAG.test(tag.value ?? "")) {
      return [422, "validation_error", "Tags should only contain ASCII letters, numbers, _ or -"]
    }
  }
  for (const value of Object.values((email.headers ?? {}) as Record<string, string>)) {
    if (/[\r\n]/.test(value)) return [422, "validation_error", "Invalid header"]
  }
  const domain = /@([^<>\s@]+)>?$/.exec(from)?.[1]?.toLowerCase()
  const known = domains.find((entry) => entry.name === domain)
  if (known?.status !== "verified" || known.sending === false) {
    return [403, "validation_error", `The ${domain} domain is not verified`]
  }
  return null
}
