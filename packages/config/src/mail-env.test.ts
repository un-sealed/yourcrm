import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { __resetEnvCache, loadEnv } from "./env"
import { mailEnvProblems, parseMailbox, selectMailTransport } from "./mail-env"

beforeEach(() => __resetEnvCache())
afterEach(() => __resetEnvCache())

describe("config/mail-env: which transport", () => {
  test("an explicit MAIL_TRANSPORT wins over the credentials that are present", () => {
    expect(
      selectMailTransport({
        NODE_ENV: "production",
        MAIL_TRANSPORT: "smtp",
        RESEND_API_KEY: "re_x",
        SMTP_HOST: "smtp.example.com",
      }),
    ).toBe("smtp")
  })

  test("Resend before SMTP when both are configured", () => {
    expect(
      selectMailTransport({
        NODE_ENV: "production",
        RESEND_API_KEY: "re_x",
        SMTP_HOST: "smtp.example.com",
      }),
    ).toBe("resend")
    expect(selectMailTransport({ NODE_ENV: "production", SMTP_HOST: "smtp.example.com" })).toBe(
      "smtp",
    )
  })

  test("nothing configured prints in development and is off in production", () => {
    expect(selectMailTransport({ NODE_ENV: "development" })).toBe("console")
    expect(selectMailTransport({ NODE_ENV: "test" })).toBe("console")
    expect(selectMailTransport({ NODE_ENV: "production" })).toBe("disabled")
  })
})

/** Everything production needs besides mail. */
const PRODUCTION = {
  NODE_ENV: "production",
  APP_URL: "https://crm.example.com",
  DATABASE_URL: "postgres://crm:a-long-private-password@db:5432/crm",
  STORAGE_ACCESS_KEY: "AKIAEXAMPLE",
  STORAGE_SECRET_KEY: "storage-secret-value",
  ENCRYPTION_KEY: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
}

describe("config/mail-env: startup checks", () => {
  test("production boots with no mail settings at all", () => {
    const env = loadEnv(PRODUCTION)
    expect(selectMailTransport(env)).toBe("disabled")
  })

  test("blank values from a compose file mean not set", () => {
    const env = loadEnv({
      ...PRODUCTION,
      MAIL_TRANSPORT: "",
      EMAIL_FROM: "",
      RESEND_API_KEY: "",
      SMTP_HOST: " ",
      SMTP_PORT: "",
      SMTP_USER: "",
      SMTP_PASS: "",
      SMTP_SECURE: "",
    })
    expect(env.SMTP_PORT).toBeUndefined()
    expect(env.SMTP_SECURE).toBeUndefined()
    expect(selectMailTransport(env)).toBe("disabled")
  })

  test("a real transport without EMAIL_FROM stops the boot and says why", () => {
    expect(() => loadEnv({ ...PRODUCTION, RESEND_API_KEY: "re_x" })).toThrow(
      /^Invalid environment configuration:\n- EMAIL_FROM: required to send email with resend$/,
    )
    __resetEnvCache()
    expect(() => loadEnv({ ...PRODUCTION, SMTP_HOST: "smtp.example.com" })).toThrow(
      /EMAIL_FROM: required to send email with smtp/,
    )
  })

  test("is reported together with everything else that is missing", () => {
    expect(() =>
      loadEnv({ ...PRODUCTION, DATABASE_URL: undefined, RESEND_API_KEY: "re_x" }),
    ).toThrow(/- DATABASE_URL: is required.*\n- EMAIL_FROM: required/)
  })

  test("development may point at a mail catcher without naming a sender", () => {
    const env = loadEnv({ NODE_ENV: "development", SMTP_HOST: "127.0.0.1", SMTP_PORT: "1035" })
    expect(env.SMTP_PORT).toBe(1035)
  })

  test("a malformed EMAIL_FROM is refused, also in development", () => {
    for (const from of ["Unsealed CRM", "a@b.example, c@d.example", "a@b.example\r\nBcc: x@y.z"]) {
      __resetEnvCache()
      expect(() =>
        loadEnv({ NODE_ENV: "development", SMTP_HOST: "localhost", EMAIL_FROM: from }),
      ).toThrow(/EMAIL_FROM: must be one address/)
    }
  })

  test("MAIL_TRANSPORT without its credentials is refused", () => {
    expect(() => loadEnv({ MAIL_TRANSPORT: "resend", EMAIL_FROM: "hello@example.com" })).toThrow(
      /RESEND_API_KEY: required/,
    )
    __resetEnvCache()
    expect(() => loadEnv({ MAIL_TRANSPORT: "smtp", EMAIL_FROM: "hello@example.com" })).toThrow(
      /SMTP_HOST: required/,
    )
    __resetEnvCache()
    expect(() => loadEnv({ MAIL_TRANSPORT: "carrier-pigeon" })).toThrow(/MAIL_TRANSPORT/)
  })

  test("a URL in SMTP_HOST, half a login and a misspelt flag are refused", () => {
    const base = { NODE_ENV: "production" as const, EMAIL_FROM: "hello@example.com" }
    expect(mailEnvProblems({ ...base, SMTP_HOST: "smtp://smtp.example.com:587" })).toEqual([
      "SMTP_HOST: must be a host name only, without smtp:// or a port",
    ])
    expect(mailEnvProblems({ ...base, SMTP_HOST: "smtp.example.com", SMTP_USER: "u" })).toEqual([
      "SMTP_USER and SMTP_PASS: set both or neither",
    ])
    expect(() => loadEnv({ SMTP_SECURE: "yes please" })).toThrow(/SMTP_SECURE/)
  })

  test("SMTP_SECURE reads true and false", () => {
    expect(loadEnv({ SMTP_SECURE: "true" }).SMTP_SECURE).toBe(true)
    __resetEnvCache()
    expect(loadEnv({ SMTP_SECURE: "false" }).SMTP_SECURE).toBe(false)
  })

  test("a broken sender does not matter while nothing is sent", () => {
    expect(mailEnvProblems({ NODE_ENV: "production", EMAIL_FROM: "nonsense" })).toEqual([])
  })
})

describe("config/mail-env: parseMailbox", () => {
  test("reads a bare address, a name and a quoted name", () => {
    expect(parseMailbox(" hello@example.com ")).toEqual({
      address: "hello@example.com",
      name: null,
    })
    expect(parseMailbox("Unsealed CRM <hello@example.com>")).toEqual({
      address: "hello@example.com",
      name: "Unsealed CRM",
    })
    expect(parseMailbox('"Acme, \\"Inc\\"" <hello@example.com>')).toEqual({
      address: "hello@example.com",
      name: 'Acme, "Inc"',
    })
    expect(parseMailbox("hello@example.com <hello@example.com>")?.name).toBeNull()
  })

  test("refuses everything that is not exactly one mailbox", () => {
    for (const value of [
      "",
      "hello",
      "hello@localhost",
      "a@b.example,c@d.example",
      "Name <a@b.example>, Other <c@d.example>",
      "<a@b.example> trailing",
      "Name <a@b.example\n>",
      "Name\u2028X <a@b.example>",
      "a b@c.example",
      `${"a".repeat(65)}@b.example`,
      `a@${"b".repeat(300)}.example`,
    ]) {
      expect(parseMailbox(value)).toBeNull()
    }
  })
})
