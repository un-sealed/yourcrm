import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { connectBridge } from "./bridge"

/**
 * A real client on one side and a small MCP server over HTTP on the other. The
 * server stands in for the CRM and keeps the headers of every request.
 */
type Seen = { method: string; authorization: string | null; version: string | null }

const stops: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
})

function crm(answer?: (request: Request) => Response | undefined) {
  const seen: Seen[] = []
  const http = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      seen.push({
        method: request.method,
        authorization: request.headers.get("authorization"),
        version: request.headers.get("mcp-protocol-version"),
      })
      const early = answer?.(request)
      if (early) return early
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const server = new Server(
        { name: "crm", version: "1" },
        { capabilities: { tools: {} }, instructions: "be kind" },
      )
      server.setRequestHandler(ListToolsRequestSchema, () => ({
        tools: [{ name: "one", inputSchema: { type: "object" as const } }],
      }))
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      })
      await server.connect(transport)
      return transport.handleRequest(request)
    },
  })
  stops.push(() => http.stop(true))
  return { seen, url: new URL(`http://127.0.0.1:${String(http.port)}/mcp`) }
}

async function bridged(endpoint: URL) {
  const [clientSide, bridgeSide] = InMemoryTransport.createLinkedPair()
  const lines: string[] = []
  await connectBridge({
    local: bridgeSide,
    endpoint,
    apiKey: "ucrm_sk_test",
    log: (line) => void lines.push(line),
  })
  const client = new Client({ name: "desktop", version: "1" })
  stops.push(() => client.close())
  return { client, lines, connect: () => client.connect(clientSide) }
}

const messageOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => "no error",
    (err: unknown) => (err as Error).message,
  )

describe("mcp-stdio/bridge", () => {
  test("passes everything on, with the key and the agreed version", async () => {
    const { seen, url } = crm()
    const { client, connect } = await bridged(url)
    await connect()
    expect(client.getServerVersion()).toEqual({ name: "crm", version: "1" })
    expect(client.getInstructions()).toBe("be kind")
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["one"])

    expect(new Set(seen.map((request) => request.authorization))).toEqual(
      new Set(["Bearer ucrm_sk_test"]),
    )
    expect(seen[0]?.version).toBeNull()
    expect(seen.at(-1)?.version).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test("a refused key is explained in the CRM's own words", async () => {
    const { url } = crm(() =>
      Response.json({ error: { message: "This API key does not work." } }, { status: 401 }),
    )
    const { connect, lines } = await bridged(url)
    expect(await messageOf(connect())).toContain("This API key does not work.")
    expect(lines).toEqual(["This API key does not work."])
  })

  test("the key does not follow a redirect", async () => {
    const other = crm()
    const { url } = crm(() => Response.redirect(other.url.href, 308))
    const { connect } = await bridged(url)
    expect(await messageOf(connect())).toContain("points to another one")
    expect(other.seen).toHaveLength(0)
  })

  test("an address without a CRM, and no address at all", async () => {
    const page = crm(() => new Response("<h1>Not found</h1>", { status: 404 }))
    expect(await messageOf((await bridged(page.url)).connect())).toContain(
      "There is no Unsealed CRM at this address",
    )
    const { connect, lines } = await bridged(new URL("http://127.0.0.1:1/mcp"))
    expect(await messageOf(connect())).toContain("Could not reach Unsealed CRM")
    expect(lines.join()).not.toContain("ucrm_sk_test")
  })

  test("holds no CRM code: it depends on the protocol and nothing else", () => {
    const read = (path: string) => readFileSync(join(import.meta.dir, path), "utf8")
    const { dependencies } = JSON.parse(read("../package.json")) as {
      dependencies: Record<string, string>
    }
    expect(Object.keys(dependencies)).toEqual(["@modelcontextprotocol/sdk"])
    for (const file of ["index.ts", "bridge.ts", "settings.ts"]) {
      expect(read(file), file).not.toMatch(/from "@unsealed-crm/)
    }
  })
})
