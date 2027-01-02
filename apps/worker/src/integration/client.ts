import type { ServerProcess } from "./processes"

export type LiveConnection = {
  readonly messages: ({ type: string } & Record<string, unknown>)[]
  close(): void
}

/** Somebody who is signed in, and uses whichever API process they are sent to. */
export type Client = {
  readonly userId: string
  post<T = Record<string, unknown>>(api: ServerProcess, path: string, body?: unknown): Promise<T>
  listen(api: ServerProcess): Promise<LiveConnection>
}

export async function signIn(api: ServerProcess, email: string): Promise<Client> {
  const login = await fetch(`${api.url}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // The password of the seed.
    body: JSON.stringify({ email, password: "Password123!" }),
  })
  const cookie = login.headers.get("set-cookie")?.split(";")[0]
  if (!login.ok || !cookie) throw new Error(`login failed: ${login.status} ${await login.text()}`)
  const { data } = (await login.json()) as { data: { user: { id: string } } }

  return {
    userId: data.user.id,
    async post<T>(server: ServerProcess, path: string, body: unknown = {}) {
      const response = await fetch(`${server.url}/api/v1${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
      return ((await response.json()) as { data: T }).data
    },
    async listen(server) {
      const messages: LiveConnection["messages"] = []
      const socket = new WebSocket(
        `${server.url.replace("http", "ws")}/api/v1/notifications/ws`,
        // Bun's addition to the standard, because a browser would do it by itself.
        { headers: { cookie } } as unknown as string[],
      )
      socket.onmessage = ({ data: text }) => messages.push(JSON.parse(String(text)))
      await new Promise((resolve, reject) => {
        socket.onopen = resolve
        socket.onerror = () => reject(new Error("no live connection"))
      })
      return { messages, close: () => socket.close() }
    },
  }
}
