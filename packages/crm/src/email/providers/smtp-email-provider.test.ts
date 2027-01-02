import { afterEach, describe, expect, test } from "bun:test"
import { createSmtpClient, type SmtpClientOptions } from "@unsealed-crm/mailer"
import {
  createTestAuthority,
  issueTestCertificate,
} from "@unsealed-crm/mailer/src/testing/certificates"
import {
  startFakeSmtpServer,
  type FakeSmtpOptions,
  type FakeSmtpServer,
} from "@unsealed-crm/mailer/src/testing/fake-smtp-server"
import { EMAIL_OUTCOME_UNKNOWN } from "../transport-error"
import type { EmailTransportSendInput } from "../types"
import { createSmtpEmailProvider } from "./smtp-email-provider"

const PASSWORD = "correct horse battery"
const MAIL_HOST = "mail.example.test"
const PUBLIC_ADDRESS = "198.41.0.4"

const authority = createTestAuthority()
const certificate = issueTestCertificate(authority, MAIL_HOST)
const secured = { certificate, login: { user: "sales", pass: PASSWORD } }

const config = {
  host: MAIL_HOST,
  username: "sales",
  fromAddress: "sales@example.test",
  fromName: "Sales",
}

const email: EmailTransportSendInput = {
  messageId: "out-1@example.test",
  inReplyTo: "CAF+Parent@mail.example.org",
  referenceIds: ["root@example.test", "CAF+Parent@mail.example.org"],
  subject: "Re: Grüße",
  from: { address: "sales@example.test", name: "Sales" },
  to: [{ address: "ada@example.org", name: "Ada" }],
  cc: [{ address: "bob@example.org" }],
  bcc: [{ address: "secret@example.org" }],
  replyTo: { address: "inbox@example.test" },
  bodyText: "Plain words.",
  bodyHtml: "<p>Nice words.</p>",
  headers: { "List-Unsubscribe": "<https://app.example.test/u/1>" },
}

const servers: FakeSmtpServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

/**
 * A provider as production runs it, except that the connection ends at the
 * fake server. What it was about to connect to is in `dialled`.
 */
async function setup(serverOptions: FakeSmtpOptions = secured, addresses = [PUBLIC_ADDRESS]) {
  const server = await startFakeSmtpServer(serverOptions)
  servers.push(server)
  const dialled: SmtpClientOptions[] = []
  const provider = createSmtpEmailProvider({
    production: true,
    resolve: async () => addresses,
    createClient: (options) => {
      dialled.push(options)
      return createSmtpClient({
        ...options,
        host: "127.0.0.1",
        port: server.port,
        ca: authority.certificate,
        timeouts: { connectMs: 400, idleMs: 400, totalMs: 800 },
      })
    },
  })
  const context = { workspaceId: "ws", connectionId: "conn", config, secret: PASSWORD }
  const connect = (changes: Record<string, unknown> = {}, secret: string | null = PASSWORD) =>
    provider.connect({
      ...context,
      displayName: "Mail",
      config: { ...config, ...changes },
      secret,
    })
  const send = (input: EmailTransportSendInput = email) => provider.sendEmail(input, context)
  return { server, provider, dialled, context, connect, send }
}

async function messageOf(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  )
  if (!(error instanceof Error)) throw new Error("expected a failure")
  return error.message
}

describe("email/smtp: connecting", () => {
  test("logs in for real, over TLS, at the address that was checked", async () => {
    const { server, connect, dialled } = await setup()
    expect(await connect()).toMatchObject({ externalAccountId: "sales@example.test" })
    expect(dialled[0]).toMatchObject({
      host: PUBLIC_ADDRESS,
      serverName: MAIL_HOST,
      port: 587,
      security: "starttls",
    })
    const login = server.commands.find((command) => command.line.startsWith("AUTH"))
    expect(login?.encrypted).toBe(true)
    expect(server.messages).toHaveLength(0)
  })

  test("a wrong password, no TLS and a silent server each say what to check", async () => {
    const wrong = await setup()
    expect(await messageOf(wrong.connect({}, "nope"))).toContain(
      "did not accept the username and password",
    )
    const plain = await setup({ login: secured.login })
    expect(await messageOf(plain.connect())).toContain("did not offer a safe connection")
    expect(plain.server.commands.some((command) => command.line.startsWith("AUTH"))).toBe(false)
    const silent = await setup({ silent: true })
    expect(await messageOf(silent.connect())).toBe(
      `We could not connect to ${MAIL_HOST} on port 587. Check the server name, the port and the security setting.`,
    )
  })

  test("the health check reports the same without throwing", async () => {
    const { provider, context } = await setup()
    expect(await provider.healthCheck(context)).toEqual({ status: "connected" })
    expect(await provider.healthCheck({ ...context, secret: "nope" })).toMatchObject({
      status: "error",
      message: expect.stringContaining("did not accept the username and password"),
    })
    expect(await provider.healthCheck({ ...context, config: {} })).toMatchObject({
      status: "error",
    })
  })
})

describe("email/smtp: our own network stays out of reach", () => {
  const privateAddresses = [
    ["127.0.0.1"],
    ["10.0.0.5"],
    ["172.18.0.2"],
    ["192.168.1.1"],
    ["169.254.169.254"],
    ["::1"],
    ["fd00::1"],
    ["::ffff:127.0.0.1"],
    // One public address does not excuse a private one next to it.
    [PUBLIC_ADDRESS, "10.0.0.5"],
  ]
  for (const addresses of privateAddresses) {
    test(`a name that resolves to ${addresses.join(" and ")}`, async () => {
      const { connect, send, provider, context, dialled, server } = await setup(secured, addresses)
      const message = await messageOf(connect())
      expect(message).toBe(
        "We could not find a public mail server with that name. Check the server name.",
      )
      expect(await provider.healthCheck(context)).toEqual({ status: "error", message })
      // A name can be pointed elsewhere after connecting, so a send checks too.
      expect(await messageOf(send())).toContain("could not be found")
      expect(dialled).toHaveLength(0)
      expect(server.connections).toBe(0)
    })
  }

  test("an unknown name reads exactly like a private one", async () => {
    const provider = createSmtpEmailProvider({
      production: true,
      resolve: async () => {
        throw new Error("getaddrinfo ENOTFOUND")
      },
    })
    const work = provider.connect({
      workspaceId: "ws",
      connectionId: "conn",
      displayName: "Mail",
      config,
      secret: PASSWORD,
    })
    expect(await messageOf(work)).toBe(
      "We could not find a public mail server with that name. Check the server name.",
    )
  })

  for (const host of [
    "localhost",
    "127.0.0.1",
    "0x7f.1",
    "2130706433",
    "db.internal",
    "minio.local",
  ]) {
    test(`${host} is refused without asking a name server`, async () => {
      let asked = 0
      const provider = createSmtpEmailProvider({
        production: true,
        resolve: async () => {
          asked += 1
          return [PUBLIC_ADDRESS]
        },
      })
      const health = await provider.healthCheck({
        workspaceId: "ws",
        connectionId: "conn",
        config: { ...config, host },
        secret: PASSWORD,
      })
      expect(health.status).toBe("error")
      expect(asked).toBe(0)
    })
  }

  test("only mail ports, always encrypted, always with a login", () => {
    const { configSchema, configFields } = createSmtpEmailProvider({ production: true })
    for (const wrong of [
      { port: 5432 },
      { port: 6379 },
      { security: "none" },
      { username: "" },
      { host: "mail.example.test/path" },
      { host: "user@mail.example.test" },
      { host: "mail.example.test\r\nRCPT" },
    ]) {
      expect(() => configSchema.parse({ ...config, ...wrong })).toThrow()
    }
    const security = configFields?.find((field) => field.name === "security")
    expect(security?.options?.map((option) => option.value)).toEqual(["starttls", "tls"])
  })
})

describe("email/smtp: settings", () => {
  const { configSchema } = createSmtpEmailProvider({ production: true })

  test("empty form fields mean the usual value", () => {
    expect(
      configSchema.parse({ ...config, port: "", security: "", fromName: " ", replyToAddress: "" }),
    ).toEqual({
      host: MAIL_HOST,
      port: 587,
      security: "starttls",
      username: "sales",
      fromAddress: "sales@example.test",
    })
    expect(configSchema.parse({ ...config, port: "465" })).toMatchObject({
      port: 465,
      security: "tls",
    })
    expect(configSchema.parse({ ...config, security: "tls" })).toMatchObject({ port: 465 })
  })

  test("port 465 with STARTTLS would only hang, so it is refused", () => {
    expect(() => configSchema.parse({ ...config, port: 465, security: "starttls" })).toThrow(
      /TLS from the start/,
    )
  })

  test("development may use a mail catcher on this computer", async () => {
    const server = await startFakeSmtpServer({})
    servers.push(server)
    const provider = createSmtpEmailProvider({ production: false })
    const context = {
      workspaceId: "ws",
      connectionId: "conn",
      config: {
        host: "127.0.0.1",
        port: server.port,
        security: "none",
        fromAddress: "sales@example.test",
      },
      secret: "unused",
    }
    expect(await provider.healthCheck(context)).toEqual({ status: "connected" })
    await provider.sendEmail(email, context)
    expect(server.messages).toHaveLength(1)
  })
})

describe("email/smtp: sending", () => {
  test("headers, both bodies and a hidden bcc", async () => {
    const { server, send } = await setup()
    expect(await send()).toMatchObject({ status: "sent", rejected: [] })
    const raw = (server.messages[0] ?? "").replace(/\r\n[ \t]+/g, " ")
    expect(raw).toContain("From: Sales <sales@example.test>")
    expect(raw).toContain("To: Ada <ada@example.org>")
    expect(raw).toContain("Cc: bob@example.org")
    expect(raw).toContain("Reply-To: inbox@example.test")
    expect(raw).toContain("Message-ID: <out-1@example.test>")
    expect(raw).toContain("In-Reply-To: <CAF+Parent@mail.example.org>")
    expect(raw).toContain("References: <root@example.test> <CAF+Parent@mail.example.org>")
    expect(raw).toContain("List-Unsubscribe: <https://app.example.test/u/1>")
    expect(raw).toContain("Subject: =?UTF-8?Q?Re=3A_Gr=C3=BC=C3=9Fe?=")
    expect(raw).toContain("Plain words.")
    expect(raw).toContain("<p>Nice words.</p>")
    expect(raw).not.toContain("secret@example.org")
    const recipients = server.commands.filter((command) => command.line.startsWith("RCPT"))
    expect(recipients.map((command) => command.line)).toEqual([
      "RCPT TO:<ada@example.org>",
      "RCPT TO:<bob@example.org>",
      "RCPT TO:<secret@example.org>",
    ])
  })

  test("a refusal is quoted, a busy server is not", async () => {
    const refused = await setup({
      ...secured,
      replies: { END: "552 5.2.3 Message exceeds maximum size" },
    })
    await expect(refused.send()).rejects.toMatchObject({
      retryable: false,
      maybeSent: false,
      message: "The mail server refused this email: “552 5.2.3 Message exceeds maximum size”",
    })
    const busy = await setup({ ...secured, replies: { RCPT: "451 4.7.1 Greylisted" } })
    await expect(busy.send()).rejects.toMatchObject({
      retryable: true,
      maybeSent: false,
      message: "The mail server is not taking this email right now. Try again in a few minutes.",
    })
  })

  test("a login that stopped working is for an admin", async () => {
    const { send } = await setup({ certificate, login: { user: "sales", pass: "changed" } })
    await expect(send()).rejects.toMatchObject({
      retryable: false,
      message:
        "The mail server did not accept the saved login. An admin can check it under Integrations.",
    })
  })

  test("a line that breaks after the message leaves the outcome open", async () => {
    const { send } = await setup({ ...secured, hangUpAt: "END" })
    await expect(send()).rejects.toMatchObject({
      retryable: false,
      maybeSent: true,
      message: EMAIL_OUTCOME_UNKNOWN,
    })
  })

  test("the password is in no message", async () => {
    const { connect, send } = await setup({ certificate, login: { user: "sales", pass: "other" } })
    expect(await messageOf(connect())).not.toContain(PASSWORD)
    expect(await messageOf(send())).not.toContain(PASSWORD)
  })
})
