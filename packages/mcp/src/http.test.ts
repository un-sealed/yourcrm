import { describe, expect, test } from "bun:test"
import { handleMcpRequest, preferredAnswer } from "./http"
import type { McpFault } from "./server"
import { createDevMcpRuntime, devMcpSession, type DevMcpRuntimeOptions } from "./test-runtime"

/** The protocol as a client sees it, request by request. */

function setup(options: DevMcpRuntimeOptions = {}) {
  const dev = createDevMcpRuntime(options)
  const faults: { err: unknown; fault: McpFault }[] = []
  const send = (body: unknown, headers: Record<string, string> = {}, method = "POST") =>
    handleMcpRequest(
      new Request("https://crm.test/mcp", {
        method,
        headers: { "content-type": "application/json", ...headers },
        ...(method === "POST"
          ? { body: typeof body === "string" ? body : JSON.stringify(body) }
          : {}),
      }),
      {
        runtime: dev.runtime,
        resolveCaller: () => devMcpSession(),
        onFault: (err, fault) => void faults.push({ err, fault }),
        maxBodyBytes: 10_000,
      },
    )
  return { dev, faults, send }
}

const call = (id: number, name: string, args: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
})

type Answer = {
  id: number | null
  result?: { isError?: boolean; content: { text: string }[] }
  error?: { code: number; message: string }
}

describe("mcp/http", () => {
  test("every request stands on its own: no session, no handshake needed", async () => {
    const { send } = setup()
    const response = await send(call(7, "unsealed_crm_ping"))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("application/json")
    expect(response.headers.get("mcp-session-id")).toBeNull()
    const answer = (await response.json()) as Answer
    expect(answer.id).toBe(7)
    expect(answer.result?.content[0]?.text).toContain('"pong":true')
  })

  test("a client that prefers an event stream gets one, and it ends", async () => {
    const { send } = setup()
    const response = await send(call(1, "unsealed_crm_ping"), { accept: "text/event-stream" })
    expect(response.headers.get("content-type")).toBe("text/event-stream")
    const text = await response.text()
    expect(text).toStartWith("event: message\ndata: ")
    expect(text).toContain('"pong\\":true')
  })

  test("which kind of answer", () => {
    expect(preferredAnswer(null)).toBe("json")
    expect(preferredAnswer("*/*")).toBe("json")
    expect(preferredAnswer("application/json")).toBe("json")
    expect(preferredAnswer("application/json, text/event-stream")).toBe("json")
    expect(preferredAnswer("text/event-stream, application/json;q=0.5")).toBe("stream")
    expect(preferredAnswer("text/event-stream;q=0.2, */*;q=0.1")).toBe("stream")
    expect(preferredAnswer("application/json;q=0, text/event-stream")).toBe("stream")
    expect(preferredAnswer("text/html")).toBeNull()
  })

  test("other methods and kinds of answer are refused in the protocol's words", async () => {
    const { send } = setup()
    for (const method of ["GET", "DELETE"]) {
      const response = await send(null, { accept: "text/event-stream" }, method)
      expect(response.status).toBe(405)
      expect(response.headers.get("allow")).toBe("POST")
    }
    expect((await send(call(1, "unsealed_crm_ping"), { accept: "text/html" })).status).toBe(406)
  })

  test("a protocol version nobody knows is a 400, a known one is not", async () => {
    const { send } = setup()
    const unknown = await send(call(1, "unsealed_crm_ping"), {
      "mcp-protocol-version": "1999-01-01",
    })
    expect(unknown.status).toBe(400)
    expect(((await unknown.json()) as Answer).error?.message).toContain("2025-06-18")
    const known = await send(call(1, "unsealed_crm_ping"), { "mcp-protocol-version": "2025-06-18" })
    expect(known.status).toBe(200)
  })

  test("broken and oversized bodies are refused without details", async () => {
    const { send } = setup()
    const broken = await send("{not json")
    expect(broken.status).toBe(400)
    expect(await broken.text()).not.toContain("at ")
    const long = await send(call(1, "unsealed_crm_search", { query: "x".repeat(20_000) }))
    expect(long.status).toBe(413)
    expect((await send("{}", { "content-type": "text/plain" })).status).toBe(415)
  })

  test("each call of a batch counts", async () => {
    const { send } = setup({ callLimit: 3 })
    const batch = Array.from({ length: 5 }, (_, n) => call(n, "unsealed_crm_ping"))
    const answers = (await (await send(batch)).json()) as Answer[]
    const refused = answers.filter((answer) => answer.result?.isError)
    expect(answers).toHaveLength(5)
    expect(refused).toHaveLength(2)
    expect(refused[0]?.result?.content[0]?.text).toContain("RATE_LIMITED")
  })

  test("a call that is cancelled in the same batch is answered all the same", async () => {
    const { send } = setup()
    const batch = [
      call(7, "unsealed_crm_ping"),
      { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } },
    ]
    for (const accept of ["application/json", "text/event-stream"]) {
      const text = send(batch, { accept }).then((response) => response.text())
      const late = Bun.sleep(1000).then(() => "no answer, and the connection stays open")
      expect(await Promise.race([text, late]), accept).toContain('"pong\\":true')
    }
  })

  test("a fault of ours is logged by the host and told without its text", async () => {
    const { dev, faults, send } = setup()
    dev.runtime.reports.execute = () => {
      throw new Error('Failed query: select "secret" from "people" where workspace_id = $1')
    }
    const text = await (await send(call(1, "unsealed_crm_list_people"))).text()
    expect(text).toContain("Something went wrong in Unsealed CRM")
    expect(text).not.toContain("secret")
    expect(text).not.toContain("select")
    expect(faults).toHaveLength(1)
    expect(faults[0]?.fault.tool).toBe("unsealed_crm_list_people")
    // The reference in the answer is the one in the log.
    expect(text).toContain(faults[0]?.fault.correlationId ?? "missing")
  })

  test("a key that is too weak learns what would help", async () => {
    const dev = createDevMcpRuntime()
    const response = await handleMcpRequest(
      new Request("https://crm.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          call(1, "unsealed_crm_propose_create_task", { title: "x", rationale: "y" }),
        ),
      }),
      {
        runtime: dev.runtime,
        resolveCaller: () =>
          devMcpSession({
            user: { id: "user_viewer", email: "v@unsealed.test" },
            memberships: [{ workspaceId: "ws_dev", role: "viewer" }],
          }),
        onFault: () => undefined,
        maxBodyBytes: 10_000,
      },
    )
    const answer = (await response.json()) as Answer
    expect(answer.result?.isError).toBe(true)
    expect(answer.result?.content[0]?.text).toContain("This API key can only read")
    expect(dev.requests).toHaveLength(0)
  })
})
