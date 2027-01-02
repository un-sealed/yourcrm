import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { createServer } from "node:http"
import { createServer as createSocket, type AddressInfo } from "node:net"
import { join } from "node:path"

/**
 * Servers a spec starts for itself: a copy of the built web app with settings of its own, and a
 * stand-in for the API that can be switched off. The shared servers cannot be used for this,
 * because other specs are running against them at the same time.
 */

const APP_DIR = join(import.meta.dirname, "..")

export async function freePort(): Promise<number> {
  const socket = createSocket()
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve))
  const { port } = socket.address() as AddressInfo
  await new Promise((resolve) => socket.close(resolve))
  return port
}

export type Running = { url: string; stop: () => Promise<void> }

/**
 * `next start` on the existing build, with `env` on top of the current environment. Rejects with
 * what the server had to say when it stops instead of starting.
 */
export async function startWeb(env: Record<string, string>): Promise<Running> {
  if (!existsSync(join(APP_DIR, ".next", "BUILD_ID"))) {
    throw new Error("This spec starts the built web app. Run `bun run build` first.")
  }
  const port = await freePort()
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

/** Answers like the API does for one signed-in owner; every list is empty. */
export async function startStubApi(port: number, email: string): Promise<Running> {
  const session = {
    user: { id: "user-1", email, name: "Stub Owner", systemRole: null },
    workspaceId: "workspace-1",
    memberships: [{ workspaceId: "workspace-1", role: "owner" }],
  }
  const server = createServer((request, response) => {
    const known = request.url?.startsWith("/api/v1/auth/me")
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ data: known ? session : [] }))
  })
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  return {
    url: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
