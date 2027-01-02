import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createServer, request, type IncomingHttpHeaders } from "node:http"
import { createServer as createSocket } from "node:net"
import { join } from "node:path"

/**
 * Servers a spec starts for itself: a copy of the built web app with settings of its own, and a
 * stand-in for the API that can be switched off. The shared servers cannot be used for this,
 * because other specs are running against them at the same time.
 */

const APP_DIR = join(import.meta.dirname, "..")

/**
 * Ports 4300 to 4399, which none of the app's own services use. Every Playwright worker has ten
 * of its own, so two specs that look for one at the same moment cannot pick the same.
 */
const FIRST_PORT = 4300 + (Number(process.env.TEST_PARALLEL_INDEX ?? 0) % 10) * 10
let handedOut = 0

export async function freePort(): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = FIRST_PORT + (handedOut++ % 10)
    if (await isFree(port)) return port
  }
  throw new Error(`Ports ${FIRST_PORT} to ${FIRST_PORT + 9} are all in use.`)
}

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createSocket()
    socket.once("error", () => resolve(false))
    socket.listen(port, () => socket.close(() => resolve(true)))
  })
}

export type Running = { url: string; stop: () => Promise<void> }

/**
 * `next start` on the existing build, with `env` on top of the current environment. Rejects with
 * what the server had to say when it stops instead of starting. Give a `port` to bring a server
 * back at the address it had.
 */
export async function startWeb(env: Record<string, string>, port?: number): Promise<Running> {
  if (!existsSync(join(APP_DIR, ".next", "BUILD_ID"))) {
    throw new Error("This spec starts the built web app. Run `bun run build` first.")
  }
  port ??= await freePort()
  const url = `http://localhost:${port}`
  // Its own process group: `next start` runs the server in a child process.
  const server = spawn(
    join(APP_DIR, "node_modules", ".bin", "next"),
    ["start", "--port", String(port)],
    {
      cwd: APP_DIR,
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, ...env },
    },
  )
  let errors = ""
  server.stderr.on("data", (chunk: Buffer) => {
    errors = (errors + chunk.toString()).slice(-4000)
  })
  const stop = async () => {
    if (server.exitCode !== null || server.pid === undefined) return
    const ended = new Promise((resolve) => server.once("exit", resolve))
    process.kill(-server.pid, "SIGTERM")
    await ended
  }

  for (let attempt = 0; attempt < 80; attempt++) {
    if (server.exitCode !== null) {
      throw new Error(`The web app stopped with code ${server.exitCode}: ${errors}`)
    }
    const up = await fetch(`${url}/health`).catch(() => null)
    if (up?.ok) return { url, stop }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  await stop()
  throw new Error(`The web app did not start on ${url}: ${errors}`)
}

/** `received` holds the headers of every request, oldest first. */
export type StubApi = Running & { received: IncomingHttpHeaders[] }

/** Answers like the API does for one signed-in owner; every list is empty. */
export async function startStubApi(
  port: number,
  email: string,
  signupMode: "open" | "invite_only" | "closed" = "open",
): Promise<StubApi> {
  const session = {
    user: { id: "user-1", email, name: "Stub Owner", systemRole: null },
    workspaceId: "workspace-1",
    memberships: [{ workspaceId: "workspace-1", role: "owner" }],
  }
  const received: IncomingHttpHeaders[] = []
  const server = createServer((request, response) => {
    received.push(request.headers)
    const answers: [string, unknown][] = [
      ["/api/v1/auth/me", session],
      ["/api/v1/auth/options", { signupMode, mailDelivers: true }],
    ]
    const known = answers.find(([path]) => request.url?.startsWith(path))
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ data: known ? known[1] : [] }))
  })
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

/** Opens a websocket the way a browser does, with any headers. The stand-in API only says 200. */
export function handshake(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const upgrade = { connection: "Upgrade", upgrade: "websocket" }
    const key = { "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" }
    const opening = request(url, { headers: { ...headers, ...upgrade, ...key } }, (answer) => {
      answer.resume()
      resolve(answer.statusCode ?? 0)
    })
    opening.on("error", reject)
    opening.end()
  })
}
