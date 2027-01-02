import { afterAll, describe, expect, test } from "bun:test"
import { createMailTransport } from "./mailer"
import { createEmailTemplates } from "./templates"
import type { RenderedEmail } from "./templates/layout"
import { createMailCatcher } from "./testing/mail-catcher"

/**
 * Every system email through a real SMTP server and back. Needs a Mailpit:
 *
 *   TEST_MAIL_CATCHER_URL=http://127.0.0.1:8025 TEST_SMTP_PORT=1025 \
 *     bun test mail-catcher.integration
 */
const catcherUrl = process.env.TEST_MAIL_CATCHER_URL

/** For a Mailpit that looks up the name of whoever connects. The README says how to stop it. */
const TIMEOUT_MS = 30_000

describe.if(Boolean(catcherUrl))("mailer: every template through a real SMTP server", () => {
  const catcher = createMailCatcher(catcherUrl ?? "")
  const transport = createMailTransport({
    NODE_ENV: "development",
    MAIL_TRANSPORT: "smtp",
    EMAIL_FROM: "Unsealed CRM <crm@example.test>",
    SMTP_HOST: new URL(catcherUrl ?? "http://127.0.0.1").hostname,
    SMTP_PORT: Number(process.env.TEST_SMTP_PORT ?? 1025),
  })
  afterAll(() => transport.close?.())

  const templates = createEmailTemplates(() => "https://crm.example.test")
  const url = "/open#token=abc"
  const name = "Zoë O'Brien"
  const emails: Record<string, RenderedEmail> = {
    verifyEmail: templates.verifyEmail({ url, name, expiresInMinutes: 1440 }),
    passwordReset: templates.passwordReset({ url, name, expiresInMinutes: 60 }),
    passwordChanged: templates.passwordChanged({ resetUrl: url, name, changedAt: new Date() }),
    workspaceInvite: templates.workspaceInvite({
      url,
      workspaceName: "Zoë & Sons",
      inviterName: name,
      roleLabel: "Member",
      expiresInMinutes: 10_080,
    }),
    portalMagicLink: templates.portalMagicLink({
      url,
      workspaceName: "Zoë & Sons",
      expiresInMinutes: 15,
    }),
    notification: templates.notification({
      title: "Ada assigned you a task: “Call Grace”",
      body: "Due tomorrow.\n\nShe asked for the new price list.",
      url,
      reason: "a task was assigned to you",
    }),
    welcome: templates.welcome({ name, workspaceName: "Zoë & Sons" }),
  }

  for (const [template, email] of Object.entries(emails)) {
    test(
      template,
      async () => {
        const address = `${template.toLowerCase()}-${crypto.randomUUID()}@example.org`
        const { id } = await transport.send({
          to: `Zoë <${address}>`,
          replyTo: "Help <help@example.test>",
          tag: template,
          ...email,
        })
        const caught = await catcher.mailTo(address)
        expect(caught).toHaveLength(1)
        const [mail] = caught
        expect(mail).toMatchObject({
          messageId: id ?? "",
          subject: email.subject,
          from: "Unsealed CRM <crm@example.test>",
          to: [`Zoë <${address}>`],
          replyTo: ["Help <help@example.test>"],
        })
        const lines = (text: string) => text.replace(/\r\n/g, "\n").trim()
        expect(lines(mail?.text ?? "")).toBe(lines(email.text))
        expect(lines(mail?.html ?? "")).toBe(lines(email.html))
        expect(mail?.headers["Auto-Submitted"]).toEqual(["auto-generated"])
        expect(mail?.headers["X-Unsealed-Category"]).toEqual([template])
        await catcher.remove(caught)
      },
      TIMEOUT_MS,
    )
  }
})
