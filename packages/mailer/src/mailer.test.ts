import { afterEach, describe, expect, test } from "bun:test"
import type { MailEnv } from "@unsealed-crm/config"
import { MailNotConfiguredError, MailSendError } from "./errors"
import { closeMailer, createMailer, createMailTransport, getMailer, setMailer } from "./mailer"
import { startFakeResendServer, type FakeResendServer } from "./testing/fake-resend-server"
import {
  startFakeSmtpServer,
  type FakeSmtpOptions,
  type FakeSmtpServer,
} from "./testing/fake-smtp-server"
import { createConsoleTransport } from "./transports/console"
import { createResendTransport } from "./transports/resend"
import { createSmtpTransport, smtpSecurityOf } from "./transports/smtp"
import type { SystemEmail } from "./types"

const from = { address: "crm@example.test", name: "Unsealed CRM" }
const email: SystemEmail = {
  to: "Grace <grace@example.org>",
  subject: "Reset your password",
  html: '<a href="https://crm.example.test/reset#token=s3cret">Reset</a>',
  text: "Reset: https://crm.example.test/reset#token=s3cret",
  tag: "password_reset",
  idempotencyKey: "reset-42",
}

const running: Array<FakeResendServer | FakeSmtpServer> = []
afterEach(async () => {
  closeMailer()
  await Promise.all(running.splice(0).map((server) => server.close()))
})

describe("mailer/transports: choice", () => {
  const production = { NODE_ENV: "production", EMAIL_FROM: "crm@example.test" } as const
  const choices: Array<[string, MailEnv, string, boolean]> = [
    ["development with nothing set prints", { NODE_ENV: "development" }, "console", false],
    ["production with nothing set is off", { NODE_ENV: "production" }, "disabled", false],
    ["a Resend key", { ...production, RESEND_API_KEY: "re_1" }, "resend", true],
    ["an SMTP host", { ...production, SMTP_HOST: "mail.example.test" }, "smtp", true],
    [
      "Resend before SMTP",
      { ...production, RESEND_API_KEY: "re_1", SMTP_HOST: "mail.example.test" },
      "resend",
      true,
    ],
    [
      "MAIL_TRANSPORT before both",
      { ...production, RESEND_API_KEY: "re_1", SMTP_HOST: "m.test", MAIL_TRANSPORT: "smtp" },
      "smtp",
      true,
    ],
  ]
  for (const [name, env, id, delivers] of choices) {
    test(`${name}: ${id}`, () => {
      const mailer = createMailer(createMailTransport(env))
      expect(mailer.transport.id).toBe(id as never)
      expect(mailer.delivers).toBe(delivers)
      mailer.transport.close?.()
    })
  }

  test("a real transport without a usable sender does not start", () => {
    const env: MailEnv = { NODE_ENV: "production", RESEND_API_KEY: "re_1" }
    expect(() => createMailTransport(env)).toThrow("EMAIL_FROM")
    expect(() => createMailTransport({ ...env, EMAIL_FROM: "a@b.test, c@d.test" })).toThrow(
      "EMAIL_FROM",
    )
  })

  test("turned off: every send says so", async () => {
    const mailer = createMailer(createMailTransport({ NODE_ENV: "production" }))
    const failure = await mailer.send(email).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(MailNotConfiguredError)
    expect(failure).toMatchObject({ code: "MAIL_NOT_CONFIGURED" })
  })

  test("one mailer per process, which a test can replace", async () => {
    const sent: SystemEmail[] = []
    setMailer(
      createMailer({
        id: "console",
        send: (message) => {
          sent.push(message)
          return Promise.resolve({ id: "1" })
        },
      }),
    )
    expect(getMailer()).toBe(getMailer())
    expect(await getMailer().send(email)).toEqual({ id: "1" })
    expect(sent).toEqual([email])
  })
})

describe("mailer/transports: SMTP encryption", () => {
  const base: MailEnv = { NODE_ENV: "production", SMTP_HOST: "m.test" }
  const cases: Array<[string, MailEnv, string]> = [
    ["production", base, "starttls"],
    ["port 465", { ...base, SMTP_PORT: 465 }, "tls"],
    ["SMTP_SECURE=true", { ...base, SMTP_SECURE: true }, "tls"],
    [
      "SMTP_SECURE=false wins over port 465",
      { ...base, SMTP_PORT: 465, SMTP_SECURE: false },
      "opportunistic",
    ],
    ["a private relay without a login", { ...base, SMTP_SECURE: false }, "opportunistic"],
    ["a login always needs TLS", { ...base, SMTP_SECURE: false, SMTP_USER: "a" }, "starttls"],
    ["a mail catcher in development", { ...base, NODE_ENV: "development" }, "opportunistic"],
  ]
  for (const [name, env, expected] of cases) {
    test(`${name}: ${expected}`, () => {
      expect(smtpSecurityOf(env)).toBe(expected as never)
    })
  }
})

describe("mailer/transports: Resend", () => {
  async function serve() {
    const server = await startFakeResendServer()
    running.push(server)
    return {
      server,
      transport: createResendTransport({ apiKey: "re_full", baseUrl: server.baseUrl, from }),
    }
  }

  test("sends from EMAIL_FROM, marked as automatic", async () => {
    const { server, transport } = await serve()
    const { id } = await transport.send({ ...email, replyTo: "help@example.test" })
    expect(server.emails).toHaveLength(1)
    expect(server.emails[0]).toMatchObject({
      id: id ?? "",
      idempotencyKey: "reset-42",
      body: {
        from: "Unsealed CRM <crm@example.test>",
        to: ["Grace <grace@example.org>"],
        reply_to: "help@example.test",
        headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All" },
        tags: [{ name: "category", value: "password_reset" }],
      },
    })
  })

  test("a retry with the same key is one email", async () => {
    const { server, transport } = await serve()
    const first = await transport.send(email)
    expect(await transport.send(email)).toEqual(first)
    expect(server.emails).toHaveLength(1)
  })

  test("two emails without a key never share Gmail's grouping value", async () => {
    const { server, transport } = await serve()
    const plain = { ...email, idempotencyKey: undefined }
    await transport.send(plain)
    await transport.send(plain)
    const references = server.emails.map(
      (sent) => (sent.body.headers as Record<string, string>)["X-Entity-Ref-ID"],
    )
    expect(new Set(references).size).toBe(2)
  })

  test("failures say whether trying again can help", async () => {
    const { server, transport } = await serve()
    server.failNext({ status: 429, name: "rate_limit_exceeded", headers: { "retry-after": "2" } })
    const busy = await transport.send(email).catch((error: unknown) => error)
    expect(busy).toBeInstanceOf(MailSendError)
    expect(busy).toMatchObject({ code: "MAIL_SEND_FAILED", retryable: true, retryAfterSeconds: 2 })
    server.failNext({ status: 403, name: "validation_error", message: "not verified" })
    const sender = await transport.send(email).catch((error: unknown) => error)
    expect(sender).toMatchObject({ code: "MAIL_SEND_FAILED", retryable: false })
    for (const error of [busy, sender]) expect(String(error)).not.toMatch(/grace|s3cret/)
  })
})

describe("mailer/transports: SMTP", () => {
  async function serve(options: FakeSmtpOptions = {}) {
    const server = await startFakeSmtpServer(options)
    running.push(server)
    return {
      server,
      transport: createSmtpTransport({
        host: "127.0.0.1",
        port: server.port,
        security: "opportunistic",
        from,
      }),
    }
  }

  test("sends both versions from EMAIL_FROM, marked as automatic", async () => {
    const { server, transport } = await serve()
    const { id } = await transport.send(email)
    const raw = server.messages[0] ?? ""
    expect(raw).toContain(`Message-ID: <${id}>`)
    expect(raw).toContain("From: Unsealed CRM <crm@example.test>")
    expect(raw).toContain("To: Grace <grace@example.org>")
    expect(raw).toContain("Auto-Submitted: auto-generated")
    expect(raw).toContain("X-Unsealed-Category: password_reset")
    expect(raw).toContain("multipart/alternative")
    expect(raw.indexOf("text/plain")).toBeLessThan(raw.indexOf("text/html"))
    transport.close?.()
  })

  test("the same key gives the same Message-ID, no key a new one", async () => {
    const { transport } = await serve()
    const first = await transport.send(email)
    expect(await transport.send(email)).toEqual(first)
    expect(first.id).toMatch(/^[0-9a-f]{32}@example\.test$/)
    const plain = { ...email, idempotencyKey: undefined }
    expect(await transport.send(plain)).not.toEqual(await transport.send(plain))
    transport.close?.()
  })

  test("one connection carries several emails", async () => {
    const { server, transport } = await serve()
    await transport.send(email)
    await transport.send(email)
    expect(server.messages).toHaveLength(2)
    expect(server.connections).toBe(1)
    transport.close?.()
  })

  test("failures say whether trying again can help, without the address", async () => {
    for (const [reply, retryable] of [
      ["451 4.3.0 try later", true],
      ["550 5.1.1 <grace@example.org> unknown", false],
    ] as const) {
      const { transport } = await serve({ replies: { RCPT: reply } })
      const error = await transport.send(email).catch((failure: unknown) => failure)
      expect(error).toBeInstanceOf(MailSendError)
      expect(error).toMatchObject({ code: "MAIL_SEND_FAILED", retryable })
      expect(String(error)).not.toMatch(/grace|s3cret/)
      transport.close?.()
    }
  })
})

describe("mailer/transports: console", () => {
  test("development prints the text, so a link can be followed", async () => {
    const lines: string[] = []
    const transport = createConsoleTransport({
      production: false,
      write: (line) => lines.push(line),
    })
    expect(await transport.send(email)).toEqual({ id: null })
    expect(lines.join("\n")).toContain("https://crm.example.test/reset#token=s3cret")
  })

  test("production prints no link, no token, no address and no subject", async () => {
    const lines: string[] = []
    const transport = createConsoleTransport({
      production: true,
      write: (line) => lines.push(line),
    })
    await transport.send(email)
    expect(lines).toEqual([
      "[mail] NOT DELIVERED, MAIL_TRANSPORT is console: password_reset to g***@example.org",
    ])
  })
})
