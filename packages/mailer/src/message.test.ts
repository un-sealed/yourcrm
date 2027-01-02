import { describe, expect, test } from "bun:test"
import { MailSendError } from "./errors"
import { formatMailbox, prepareSystemEmail } from "./message"

const email = { to: "ada@example.test", subject: "Hello", html: "<p>Hi</p>", text: "Hi" }

describe("mailer/message: header injection", () => {
  const recipients = [
    "ada@example.test\r\nBcc: victim@example.test",
    "ada@example.test, victim@example.test",
    "ada@example.test;victim@example.test",
    "Ada <ada@example.test>, <victim@example.test>",
    "Ada <ada@example.test>\nX-Header: 1",
    "Ada <ada@example.test> victim@example.test",
    "ada@example.test\u2028Bcc: victim@example.test",
    "ada@localhost",
    "",
  ]
  for (const to of recipients) {
    test(`refuses ${JSON.stringify(to)}`, () => {
      expect(() => prepareSystemEmail({ ...email, to })).toThrow(MailSendError)
      if (to) expect(() => prepareSystemEmail({ ...email, replyTo: to })).toThrow(MailSendError)
    })
  }

  test("a refusal never repeats the address", () => {
    try {
      prepareSystemEmail({ ...email, to: "secret person@example.test" })
      throw new Error("expected a refusal")
    } catch (error) {
      expect(error).toMatchObject({ code: "MAIL_SEND_FAILED", retryable: false })
      expect((error as Error).message).not.toContain("secret")
    }
  })

  test("the subject becomes one line of bounded length", () => {
    const attack = "Hi\r\nBcc: victim@example.test\r\n\r\n<b>body</b>"
    expect(prepareSystemEmail({ ...email, subject: attack }).subject).toBe(
      "Hi Bcc: victim@example.test <b>body</b>",
    )
    expect([...prepareSystemEmail({ ...email, subject: "🙂".repeat(400) }).subject]).toHaveLength(
      250,
    )
    expect(() => prepareSystemEmail({ ...email, subject: " \r\n " })).toThrow(MailSendError)
  })

  test("both versions are required", () => {
    expect(() => prepareSystemEmail({ ...email, text: " " })).toThrow(MailSendError)
    expect(() => prepareSystemEmail({ ...email, html: "" })).toThrow(MailSendError)
  })

  test("tags and keys only keep what a header may carry", () => {
    const prepared = prepareSystemEmail({
      ...email,
      tag: "password reset\r\n: x",
      idempotencyKey: "reset:ada@example.test\r\n",
    })
    expect(prepared.tag).toBe("password_reset_x")
    expect(prepared.idempotencyKey).toMatch(/^[0-9a-f]{64}$/)
    expect(prepareSystemEmail({ ...email, idempotencyKey: "reset.42" }).idempotencyKey).toBe(
      "reset.42",
    )
  })
})

describe("mailer/message: names", () => {
  test("are quoted when they need to be", () => {
    const address = "a@example.test"
    expect(formatMailbox({ address, name: null })).toBe(address)
    expect(formatMailbox({ address, name: "Zoë Ågren" })).toBe(`Zoë Ågren <${address}>`)
    expect(formatMailbox({ address, name: 'Ada "A" <b>, Inc.' })).toBe(
      `"Ada \\"A\\" <b>, Inc." <${address}>`,
    )
    expect(formatMailbox({ address, name: "Ada\r\nBcc: x" })).toBe(`"Ada Bcc: x" <${address}>`)
  })
})
