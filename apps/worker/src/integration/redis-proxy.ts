import { connect, createServer, type Socket } from "node:net"

export type RedisProxy = {
  /** What the processes under test use instead of the real address. */
  readonly url: string
  /** From now on it looks as if Redis was stopped: open connections break, new ones are refused. */
  cut(): Promise<void>
  /** From now on it takes everything and answers nothing. */
  freeze(): void
  /** Back to normal. What was sent to a frozen Redis still arrives. */
  restore(): Promise<void>
}

/** Stands in front of Redis, so that a test can take it away and give it back. */
export async function startRedisProxy(redisUrl: string, port: number): Promise<RedisProxy> {
  const target = new URL(redisUrl)
  const url = new URL(redisUrl)
  url.hostname = "127.0.0.1"
  url.port = String(port)

  const open = new Set<Socket>()
  let isFrozen = false
  const server = createServer((client) => {
    const upstream = connect(Number(target.port || 6379), target.hostname)
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      open.add(from)
      from.on("data", (data) => to.write(data))
      from.on("error", () => undefined)
      from.on("close", () => {
        open.delete(from)
        to.destroy()
      })
      if (isFrozen) from.pause()
    }
  })
  const listen = () =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(port, "127.0.0.1", resolve)
    })

  await listen()
  return {
    url: url.toString(),
    cut: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        for (const socket of open) socket.destroy()
      }),
    freeze() {
      isFrozen = true
      for (const socket of open) socket.pause()
    },
    async restore() {
      isFrozen = false
      for (const socket of open) socket.resume()
      if (!server.listening) await listen()
    },
  }
}
