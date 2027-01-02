import { afterEach, describe, expect, test } from "bun:test"
import { createSmtpClient, SmtpClientError, type SmtpClientOptions } from "./smtp-client"
import { createTestAuthority, issueTestCertificate } from "./testing/certificates"
import {
  startFakeSmtpServer,
  type FakeSmtpOptions,
  type FakeSmtpServer,
} from "./testing/fake-smtp-server"

const authority = createTestAuthority()
const certificate = issueTestCertificate(authority, "mail.example.test")
const login = { user: "ada@example.test", pass: "correct horse" }

const message = {
  from: { address: "crm@example.test", name: "Unsealed CRM" },
  to: [{ address: "ada@example.test", name: null }],
  subject: "Hello",
  text: "Plain text",
  html: "<p>HTML text</p>",
  messageId: "abc@example.test",
}

const running: FakeSmtpServer[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()))
})

async function serve(options: FakeSmtpOptions = {}): Promise<FakeSmtpServer> {
  const server = await startFakeSmtpServer(options)
  running.push(server)
  return server
}

function clientFor(server: FakeSmtpServer, options: Partial<SmtpClientOptions> = {}) {
  return createSmtpClient({
    host: "127.0.0.1",
    port: server.port,
    security: "starttls",
    serverName: "mail.example.test",
    ca: authority.certificate,
    ...options,
  })
}

async function failureOf(operation: Promise<unknown>): Promise<SmtpClientError> {
  try {
    await operation
  } catch (error) {
    if (error instanceof SmtpClientError) return error
    throw error
  }
  throw new Error("expected the operation to fail")
}

describe("mailer/smtp-client: encryption", () => {
  test("STARTTLS: login and message only travel after the switch to TLS", async () => {
    const server = await serve({ certificate, login })
    await clientFor(server, { auth: login }).send(message)
    expect(server.messages).toHaveLength(1)
    for (const { line, encrypted } of server.commands) {
      if (/^(AUTH|MAIL|RCPT|DATA)/.test(line)) expect(encrypted).toBe(true)
    }
    expect(server.commands.some(({ line }) => line.startsWith("AUTH PLAIN"))).toBe(true)
  })

  test("TLS from the first byte", async () => {
    const server = await serve({ certificate, implicitTls: true, login })
    await clientFor(server, { security: "tls", auth: login }).send(message)
    expect(server.messages).toHaveLength(1)
  })

  test("a server that stops offering STARTTLS gets neither login nor message", async () => {
    const server = await serve({ offerStartTls: false, login })
    const error = await failureOf(clientFor(server, { auth: login }).send(message))
    expect(error.kind).toBe("tls")
    expect(server.commands.some(({ line }) => /^(AUTH|MAIL|DATA)/.test(line))).toBe(false)
  })

  for (const mode of ["starttls", "tls"] as const) {
    test(`${mode}: a certificate from nobody we trust is refused`, async () => {
      const server = await serve({ certificate, implicitTls: mode === "tls", login })
      const error = await failureOf(
        clientFor(server, { security: mode, auth: login, ca: undefined }).verify(),
      )
      expect(error.kind).toBe("tls")
      expect(error.retryable).toBe(false)
      expect(server.commands.some(({ line }) => line.startsWith("AUTH"))).toBe(false)
    })

    test(`${mode}: a trusted certificate for another name is refused`, async () => {
      const server = await serve({
        certificate: issueTestCertificate(authority, "other.example.test"),
        implicitTls: mode === "tls",
        login,
      })
      const error = await failureOf(clientFor(server, { security: mode, auth: login }).verify())
      expect(error.kind).toBe("tls")
      expect(server.commands.some(({ line }) => line.startsWith("AUTH"))).toBe(false)
    })

    test(`${mode}: an expired certificate is refused`, async () => {
      const server = await serve({
        certificate: issueTestCertificate(authority, "mail.example.test", { expired: true }),
        implicitTls: mode === "tls",
        login,
      })
      const error = await failureOf(clientFor(server, { security: mode, auth: login }).verify())
      expect(error.kind).toBe("tls")
    })
  }

  test("opportunistic: plain without TLS, encrypted with a self-made certificate", async () => {
    const plain = await serve()
    await clientFor(plain, { security: "opportunistic" }).send(message)
    expect(plain.messages).toHaveLength(1)

    const encrypted = await serve({ certificate })
    await clientFor(encrypted, { security: "opportunistic", ca: undefined }).send(message)
    expect(encrypted.commands.find(({ line }) => line.startsWith("MAIL"))?.encrypted).toBe(true)
  })
})

describe("mailer/smtp-client: verify", () => {
  test("passes with the right login and sends nothing", async () => {
    const server = await serve({ certificate, login })
    await clientFor(server, { auth: login }).verify()
    expect(server.commands.some(({ line }) => line.startsWith("MAIL"))).toBe(false)
  })

  test("fails with a wrong password", async () => {
    const server = await serve({ certificate, login })
    const error = await failureOf(
      clientFor(server, { auth: { user: login.user, pass: "wrong" } }).verify(),
    )
    expect(error).toMatchObject({ kind: "auth", responseCode: 535, retryable: false })
  })

  test("fails when the server offers no login, instead of skipping the check", async () => {
    const server = await serve({ certificate })
    const error = await failureOf(clientFor(server, { auth: login }).verify())
    expect(error.kind).toBe("auth")
    expect((await failureOf(clientFor(server, { auth: login }).send(message))).kind).toBe("auth")
    expect(server.messages).toHaveLength(0)
  })

  test("a line that dies after the message leaves open whether it arrived", async () => {
    for (const pool of [false, true]) {
      const server = await serve({ hangUpAt: "END" })
      const client = clientFor(server, { security: "opportunistic", pool })
      const error = await failureOf(client.send(message))
      // Once, also with kept connections: a second try could be a second email.
      expect(server.messages).toHaveLength(1)
      expect(error).toMatchObject({ maybeDelivered: true, responseCode: null })
      client.close()
    }
  })

  test("a line that dies before the message leaves nothing open", async () => {
    for (const pool of [false, true]) {
      const server = await serve({ hangUpAt: "RCPT" })
      const client = clientFor(server, { security: "opportunistic", pool })
      const error = await failureOf(client.send(message))
      expect(server.messages).toHaveLength(0)
      expect(error).toMatchObject({ maybeDelivered: false, retryable: true })
      // A kept connection may have been closed before, so that one is tried twice.
      expect(server.connections).toBe(pool ? 2 : 1)
      client.close()
    }
  })

  test("any reply settles it: the message was not taken", async () => {
    for (const replies of [{ END: "451 4.3.0 later" }, { END: "554 5.7.1 spam" }]) {
      const server = await serve({ replies })
      const client = clientFor(server, { security: "opportunistic" })
      const error = await failureOf(client.send(message))
      expect(error).toMatchObject({ kind: "refused", maybeDelivered: false })
      // For the people who have to fix it. The message stays free of it.
      expect(error.detail).toBe(replies.END)
      expect(error.message).not.toContain("5.7.1")
    }
  })

  test("a closed port and a silent server end quickly and may be tried again", async () => {
    const server = await serve()
    const { port } = server
    await server.close()
    running.length = 0
    const closed = await failureOf(
      createSmtpClient({ host: "127.0.0.1", port, security: "opportunistic" }).verify(),
    )
    expect(closed).toMatchObject({ kind: "connect", retryable: true, maybeDelivered: false })

    const silent = await serve({ silent: true })
    const started = Date.now()
    const stalled = await failureOf(
      clientFor(silent, { timeouts: { connectMs: 200, totalMs: 400 } }).verify(),
    )
    expect(stalled).toMatchObject({ kind: "timeout", retryable: true })
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})

describe("mailer/smtp-client: what the server answers", () => {
  const cases = [
    { reply: { RCPT: "550 5.1.1 no such user" }, kind: "refused", code: 550, retryable: false },
    { reply: { RCPT: "450 4.2.0 greylisted" }, kind: "refused", code: 450, retryable: true },
    { reply: { MAIL: "553 5.7.1 not your sender" }, kind: "refused", code: 553, retryable: false },
    { reply: { END: "554 5.7.1 looks like spam" }, kind: "refused", code: 554, retryable: false },
    { reply: { END: "451 4.3.0 try later" }, kind: "refused", code: 451, retryable: true },
    { reply: { GREETING: "554 no service" }, kind: "connect", code: 554, retryable: false },
  ] as const
  for (const { reply, kind, code, retryable } of cases) {
    test(`${Object.values(reply)[0]}: ${retryable ? "try again" : "give up"}`, async () => {
      const server = await serve({ certificate, replies: reply })
      const error = await failureOf(clientFor(server).send(message))
      expect(error).toMatchObject({ kind, responseCode: code, retryable })
      // The server's own words can name the recipient, so they stay in `cause`.
      expect(error.message).not.toContain("no such user")
    })
  }

  test("a pool reuses one connection and close() lets it go", async () => {
    const server = await serve({ certificate, login })
    const client = clientFor(server, { auth: login, pool: true })
    for (let i = 0; i < 3; i += 1)
      await client.send({ ...message, messageId: `m${i}@example.test` })
    client.close()
    expect(server.messages).toHaveLength(3)
    expect(server.connections).toBe(1)
  })
})

describe("mailer/smtp-client: headers", () => {
  test("threading, names, cc, reply-to and hidden bcc", async () => {
    const server = await serve({ certificate })
    await clientFor(server).send({
      ...message,
      from: { address: "crm@example.test", name: 'Zoë "Z" Ågren, Sales' },
      cc: [{ address: "cc@example.test", name: null }],
      bcc: [{ address: "secret@example.test", name: null }],
      replyTo: { address: "reply@example.test", name: null },
      messageId: "CaseSensitive+Id@example.test",
      inReplyTo: "parent@mail.gmail.test",
      references: ["root@mail.gmail.test", "parent@mail.gmail.test"],
    })
    const raw = (server.messages[0] ?? "").replace(/\r\n[ \t]+/g, " ")
    const [head = "", body = ""] = raw.split("\r\n\r\n", 2)
    expect(head).toContain("Message-ID: <CaseSensitive+Id@example.test>")
    expect(head).toContain("In-Reply-To: <parent@mail.gmail.test>")
    expect(head).toContain("References: <root@mail.gmail.test> <parent@mail.gmail.test>")
    expect(head).toContain("Cc: cc@example.test")
    expect(head).toContain("Reply-To: reply@example.test")
    expect(head).toMatch(/^From: .*<crm@example\.test>$/m)
    expect(raw).not.toContain("secret@example.test")
    expect(server.commands.some(({ line }) => line.includes("RCPT TO:<secret@example.test>"))).toBe(
      true,
    )
    expect(head).toMatch(/Content-Type: multipart\/alternative/)
    expect(body).toBeDefined()
    expect(raw).toContain("Plain text")
    expect(raw).toContain("HTML text")
  })

  test("line breaks in any field stay inside that field", async () => {
    const server = await serve({ certificate })
    const attack = "x\r\nBcc: victim@example.test\r\n\r\nbody"
    await clientFor(server).send({
      ...message,
      from: { address: "crm@example.test", name: attack },
      subject: attack,
      headers: { "X-Note": attack },
      messageId: "id@example.test",
      references: [`ref@example.test>\r\nBcc: <victim@example.test`],
    })
    const head = (server.messages[0] ?? "").split("\r\n\r\n")[0] ?? ""
    const names = head
      .split("\r\n")
      .filter((line) => !/^[ \t]/.test(line))
      .map((line) => line.split(":")[0]?.toLowerCase())
    expect(names).not.toContain("bcc")
    expect(head).toContain('From: "x Bcc: victim@example.test body" <crm@example.test>')
    expect(server.commands.filter(({ line }) => line.startsWith("RCPT"))).toHaveLength(1)
  })
})
