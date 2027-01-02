import type { ServerProcess } from "./processes"

export type LiveConnection = {
  readonly messages: ({ type: string } & Record<string, unknown>)[]
  /** Settles when the connection ends, with the code it ended with. */
  readonly closed: Promise<number>
  close(): void
}

/** Somebody who is signed in, and uses whichever API process they are sent to. */
export type Client = {
  readonly userId: string
  get<T>(api: ServerProcess, path: string): Promise<T>
  post<T = Record<string, unknown>>(api: ServerProcess, path: string, body?: unknown): Promise<T>
  put(api: ServerProcess, path: string, body: unknown): Promise<unknown>
  /** With an `origin`, as if that website had opened the connection. */
  listen(api: ServerProcess, origin?: string): Promise<LiveConnection>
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

  const send = async (method: string, server: ServerProcess, path: string, body?: unknown) => {
    const response = await fetch(`${server.url}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
    return ((await response.json()) as { data: unknown }).data
  }

  return {
    userId: data.user.id,
    get: async <T>(server: ServerProcess, path: string) => (await send("GET", server, path)) as T,
    post: async <T>(server: ServerProcess, path: string, body: unknown = {}) =>
      (await send("POST", server, path, body)) as T,
    put: (server, path, body) => send("PUT", server, path, body),
    async listen(server, origin = server.url) {
      const messages: LiveConnection["messages"] = []
      const socket = new WebSocket(
        `${server.url.replace("http", "ws")}/api/v1/notifications/ws`,
        // Bun's addition to the standard, because a browser would do it by itself.
        { headers: { cookie, origin } } as unknown as string[],
      )
      socket.onmessage = ({ data: text }) => messages.push(JSON.parse(String(text)))
      const closed = new Promise<number>((resolve) => {
        socket.onclose = ({ code }) => resolve(code)
      })
      await new Promise((resolve, reject) => {
        socket.onopen = resolve
        socket.onerror = () => reject(new Error("no live connection"))
      })
      return { messages, closed, close: () => socket.close() }
    },
  }
}
