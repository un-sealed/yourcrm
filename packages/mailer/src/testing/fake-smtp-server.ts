import { createServer, type Server, type Socket } from "node:net"
import { createSecureContext, createServer as createTlsServer, TLSSocket } from "node:tls"

/**
 * A small SMTP server that misbehaves on request. The live check against a
 * real mail catcher shows that mail arrives; this shows what the client does
 * when a server refuses, stalls, lies about TLS or offers no login.
 */
export type FakeSmtpOptions = {
  /** Serve TLS from the first byte, like port 465. */
  implicitTls?: boolean
  certificate?: { certificate: string; key: string }
  /** Announce STARTTLS. Defaults to whether a certificate was given. */
  offerStartTls?: boolean
  /** Announce AUTH PLAIN and accept exactly this login. */
  login?: { user: string; pass: string }
  /** Replies that replace the normal one, by command verb. */
  replies?: Partial<Record<"GREETING" | "MAIL" | "RCPT" | "DATA" | "END", string>>
  /** Accept the connection and then say nothing. */
  silent?: boolean
  /** Close the connection instead of answering: at a command, or after the whole message. */
  hangUpAt?: "RCPT" | "END"
}

export type FakeSmtpServer = {
  port: number
  /** Every command line as received, with whether the connection was encrypted by then. */
  commands: Array<{ line: string; encrypted: boolean }>
  messages: string[]
  connections: number
  close(): Promise<void>
}

export async function startFakeSmtpServer(options: FakeSmtpOptions = {}): Promise<FakeSmtpServer> {
  const sockets = new Set<Socket>()
  const state: FakeSmtpServer = {
    port: 0,
    commands: [],
    messages: [],
    connections: 0,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
  const secureContext = options.certificate
    ? { cert: options.certificate.certificate, key: options.certificate.key }
    : null

  const onConnection = (socket: Socket) => {
    state.connections += 1
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
    socket.on("error", () => socket.destroy())
    if (options.silent) return
    serve(socket, Boolean(options.implicitTls), true)
  }

  const server: Server = options.implicitTls
    ? createTlsServer({ ...secureContext }, onConnection)
    : createServer(onConnection)

  function serve(socket: Socket, encrypted: boolean, greet: boolean) {
    let buffer = ""
    let receivingMessage = false
    const reply = (text: string) => socket.write(`${text}\r\n`)
    if (greet) reply(options.replies?.GREETING ?? "220 fake.test ESMTP")

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("latin1")
      for (;;) {
        if (receivingMessage) {
          const end = buffer.indexOf("\r\n.\r\n")
          if (end < 0) return
          state.messages.push(buffer.slice(0, end))
          buffer = buffer.slice(end + 5)
          receivingMessage = false
          if (options.hangUpAt === "END") return socket.destroy()
          reply(options.replies?.END ?? "250 2.0.0 queued")
          continue
        }
        const end = buffer.indexOf("\r\n")
        if (end < 0) return
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        state.commands.push({ line, encrypted })
        const verb = (line.split(" ")[0] ?? "").toUpperCase()
        if (verb === options.hangUpAt) return socket.destroy()

        if (verb === "EHLO") {
          const starttls = options.offerStartTls ?? Boolean(options.certificate)
          reply(
            [
              "250-fake.test",
              ...(starttls && !encrypted ? ["250-STARTTLS"] : []),
              ...(options.login ? ["250-AUTH PLAIN"] : []),
              "250 SIZE 10000000",
            ].join("\r\n"),
          )
        } else if (verb === "STARTTLS") {
          if (!secureContext) {
            reply("502 5.5.1 not supported")
            continue
          }
          socket.removeListener("data", onData)
          reply("220 go ahead")
          const secure = new TLSSocket(socket, {
            isServer: true,
            secureContext: createSecureContext(secureContext),
          })
          secure.on("error", () => secure.destroy())
          serve(secure, true, false)
          return
        } else if (verb === "AUTH") {
          const given = Buffer.from(line.split(" ")[2] ?? "", "base64").toString("utf8")
          const accepted =
            options.login && given === `\u0000${options.login.user}\u0000${options.login.pass}`
          if (!options.login) reply("503 5.5.1 no login here")
          else reply(accepted ? "235 2.7.0 welcome" : "535 5.7.8 wrong user or password")
        } else if (verb === "MAIL") reply(options.replies?.MAIL ?? "250 2.1.0 sender ok")
        else if (verb === "RCPT") reply(options.replies?.RCPT ?? "250 2.1.5 recipient ok")
        else if (verb === "DATA") {
          const answer = options.replies?.DATA ?? "354 go on"
          receivingMessage = answer.startsWith("354")
          reply(answer)
        } else if (verb === "QUIT") {
          reply("221 2.0.0 bye")
          socket.end()
        } else reply("250 2.0.0 ok")
      }
    }
    socket.on("data", onData)
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const address = server.address()
  state.port = typeof address === "object" && address ? address.port : 0
  return state
}
