import { afterEach, describe, expect, test } from "bun:test"
import type { IntegrationWebhookDelivery } from "@unsealed-crm/integrations"
import { createResendClient } from "@unsealed-crm/mailer"
import {
  startFakeResendServer,
  type FakeResendOptions,
  type FakeResendServer,
} from "@unsealed-crm/mailer/src/testing/fake-resend-server"
import { inboundEmailMessageSchema, type InboundEmailMessageInput } from "../schemas"
import { EMAIL_OUTCOME_UNKNOWN } from "../transport-error"
import type { EmailTransportSendInput, InboundEmailFiles } from "../types"
import { createResendEmailProvider } from "./resend-email-provider"

const config = { fromAddress: "sales@example.test", fromName: "Sales, EMEA" }
const ROW_ID = "0b6d2c9e-6a51-4a8f-9f6c-0d0c6f3f7a11"

const email: EmailTransportSendInput = {
  messageId: "out-2@example.test",
  inReplyTo: "CAF+Parent@mail.example.org",
  referenceIds: ["root@example.test", "CAF+Parent@mail.example.org"],
  subject: "Re: Budget",
  from: { address: "sales@example.test", name: "Sales, EMEA" },
  to: [{ address: "ada@example.org", name: "Ada" }],
  cc: [{ address: "bob@example.org" }],
  bcc: [{ address: "secret@example.org" }],
  replyTo: { address: "inbox@example.test" },
  bodyText: "Plain words.",
  bodyHtml: "<p>Nice words.</p>",
  headers: { "List-Unsubscribe": "<https://app.example.test/u/1>" },
  emailMessageId: ROW_ID,
  idempotencyKey: `crm-${ROW_ID}`,
}

const servers: FakeResendServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

async function setup(options: FakeResendOptions & { secret?: string } = {}) {
  const server = await startFakeResendServer(options)
  servers.push(server)
  const inbound: InboundEmailMessageInput[] = []
  const files: InboundEmailFiles[] = []
  const answer = { missing: 0 }
  const updates: unknown[] = []
  const provider = createResendEmailProvider({
    handlers: {
      onInboundEmail: async (input) => {
        inbound.push(input)
        return { messageId: "row-1" }
      },
      onInboundFiles: async (input) => {
        files.push(input)
        return answer
      },
      onDeliveryUpdate: async (input) => {
        updates.push(input)
        return { status: "updated" }
      },
    },
    createClient: ({ apiKey }) =>
      createResendClient({ apiKey, baseUrl: server.baseUrl, timeoutMs: 300 }),
  })
  const context = {
    workspaceId: "ws",
    connectionId: "conn",
    config: config as Record<string, unknown>,
    secret: options.secret ?? "re_full",
  }
  const deliver = (payload: unknown, changes: Partial<IntegrationWebhookDelivery> = {}) => {
    if (!provider.webhook) throw new Error("no webhook")
    return provider.webhook.handle({
      workspaceId: "ws",
      connectionId: "conn",
      providerId: "resend",
      config,
      providerEventId: "msg_1",
      eventType: null,
      headers: {},
      rawBody: JSON.stringify(payload),
      payload,
      readSecret: async () => context.secret,
      ...changes,
    })
  }
  return { server, provider, context, inbound, updates, deliver, files, answer }
}

async function connectFailure(options: FakeResendOptions & { secret?: string }): Promise<string> {
  const { provider, context } = await setup(options)
  const error = await provider.connect({ ...context, displayName: "Resend" }).then(
    () => null,
    (e: unknown) => e,
  )
  if (!(error instanceof Error)) throw new Error("expected a failure")
  return error.message
}

describe("email/resend: connecting", () => {
  test("a full key on a verified domain needs no test email", async () => {
    const { server, provider, context } = await setup()
    expect(await provider.connect({ ...context, displayName: "Resend" })).toEqual({
      externalAccountId: "sales@example.test",
      scopes: ["email.send", "email.receive"],
    })
    expect(server.emails).toHaveLength(0)
  })

  test("a sending-only key proves itself with an email to Resend's test address", async () => {
    const { server, provider, context } = await setup({ secret: " re_sending\n" })
    expect(await provider.connect({ ...context, displayName: "Resend" })).toMatchObject({
      scopes: ["email.send"],
    })
    expect(server.emails.map((sent) => sent.body.to)).toEqual([["delivered@resend.dev"]])
  })

  test("each failure says what to do", async () => {
    expect(await connectFailure({ secret: "re_wrong" })).toBe(
      "Resend did not accept this API key. Copy it again from Resend.",
    )
    expect(await connectFailure({ domains: [{ name: "other.test", status: "verified" }] })).toBe(
      "example.test is not set up in this Resend account. Add the domain at Resend and verify it, then connect again.",
    )
    expect(await connectFailure({ domains: [{ name: "example.test", status: "pending" }] })).toBe(
      "Resend does not allow sending from example.test yet. Verify the domain at Resend, then connect again.",
    )
    expect(
      await connectFailure({
        domains: [{ name: "other.test", status: "x" }],
        secret: "re_sending",
      }),
    ).toContain("Verify the domain at Resend")
  })

  test("the health check", async () => {
    const healthy = await setup()
    expect(await healthy.provider.healthCheck(healthy.context)).toEqual({ status: "connected" })
    // Nothing is wrong with a busy account or with a key that may only send.
    healthy.server.failNext({ status: 429, name: "rate_limit_exceeded" })
    expect(await healthy.provider.healthCheck(healthy.context)).toEqual({ status: "connected" })
    const sending = { ...healthy.context, secret: "re_sending" }
    expect(await healthy.provider.healthCheck(sending)).toEqual({ status: "connected" })
    expect(healthy.server.emails).toHaveLength(0)

    const wrong = { ...healthy.context, secret: "re_wrong" }
    expect(await healthy.provider.healthCheck(wrong)).toMatchObject({ status: "error" })
    healthy.server.stall = true
    expect(await healthy.provider.healthCheck(healthy.context)).toEqual({
      status: "error",
      message: "Resend could not be reached. Try again in a few minutes.",
    })

    const shaky = await setup({ domains: [{ name: "example.test", status: "temporary_failure" }] })
    expect(await shaky.provider.healthCheck(shaky.context)).toMatchObject({
      status: "connected",
      message: expect.stringContaining("DNS records"),
    })
    const lost = await setup({ domains: [{ name: "example.test", status: "failed" }] })
    expect(await lost.provider.healthCheck(lost.context)).toMatchObject({ status: "error" })
  })
})

describe("email/resend: sending", () => {
  test("every part of the email, and our id at the end of References", async () => {
    const { server, provider, context } = await setup()
    const sent = await provider.sendEmail(email, context)
    expect(sent).toMatchObject({ status: "sent", providerMessageId: server.emails[0]?.id })
    expect(server.emails[0]).toMatchObject({
      idempotencyKey: `crm-${ROW_ID}`,
      body: {
        from: '"Sales, EMEA" <sales@example.test>',
        to: ["Ada <ada@example.org>"],
        cc: ["bob@example.org"],
        bcc: ["secret@example.org"],
        reply_to: "inbox@example.test",
        subject: "Re: Budget",
        text: "Plain words.",
        html: "<p>Nice words.</p>",
        headers: {
          "List-Unsubscribe": "<https://app.example.test/u/1>",
          "In-Reply-To": "<CAF+Parent@mail.example.org>",
          References: "<root@example.test> <CAF+Parent@mail.example.org> <out-2@example.test>",
        },
        tags: [{ name: "crm_message", value: ROW_ID }],
      },
    })
  })

  test("a repeat is recognised, and a changed email under the same key is not sent", async () => {
    const { server, provider, context } = await setup()
    const first = await provider.sendEmail(email, context)
    const again = await provider.sendEmail(email, context)
    expect(again.providerMessageId).toBe(first.providerMessageId ?? "")
    await expect(
      provider.sendEmail({ ...email, bodyText: "Other words." }, context),
    ).rejects.toMatchObject({
      retryable: false,
      maybeSent: true,
      message: EMAIL_OUTCOME_UNKNOWN,
    })
    expect(server.emails).toHaveLength(1)
  })

  const failures: {
    name: string
    failure: Parameters<FakeResendServer["failNext"]>[0]
    expected: Record<string, unknown>
  }[] = [
    {
      name: "a key that was switched off",
      failure: { status: 401, name: "validation_error", message: "API key is invalid" },
      expected: {
        retryable: false,
        message:
          "Resend did not accept the saved API key. An admin can check it under Integrations.",
      },
    },
    {
      name: "a domain that lost its verification",
      failure: { status: 403, name: "validation_error", message: "The domain is not verified" },
      expected: {
        retryable: false,
        message:
          "Resend does not allow sending from sales@example.test. An admin can check the domain at Resend.",
      },
    },
    {
      name: "an email it will not take",
      failure: { status: 422, name: "validation_error", message: "Attachment is too large" },
      expected: {
        retryable: false,
        message: "Resend refused this email: “Attachment is too large”",
      },
    },
    {
      name: "too many at once",
      failure: { status: 429, name: "rate_limit_exceeded", headers: { "retry-after": "2" } },
      expected: { retryable: true, retryAfterSeconds: 2, maybeSent: false },
    },
    {
      name: "the monthly limit",
      failure: { status: 429, name: "monthly_quota_exceeded" },
      expected: { retryable: false },
    },
    {
      name: "an outage",
      failure: { status: 503, name: "service_unavailable" },
      expected: {
        retryable: true,
        maybeSent: false,
        message: "Resend could not be reached. Try again in a few minutes.",
      },
    },
    {
      name: "a gateway that lost the answer",
      failure: { status: 504 },
      expected: { retryable: true, maybeSent: true, message: EMAIL_OUTCOME_UNKNOWN },
    },
  ]
  for (const { name, failure, expected } of failures) {
    test(`failing because of ${name}`, async () => {
      const { server, provider, context } = await setup()
      server.failNext(failure)
      await expect(provider.sendEmail(email, context)).rejects.toMatchObject(expected)
    })
  }
})

describe("email/resend: delivery news", () => {
  const sent = { email_id: "re-1", tags: { crm_message: ROW_ID } }

  const cases: { event: Record<string, unknown>; update: Record<string, unknown> }[] = [
    { event: { type: "email.delivered", data: sent }, update: { status: "delivered" } },
    {
      event: {
        type: "email.bounced",
        data: { ...sent, bounce: { type: "Permanent", message: "No such user." } },
      },
      update: {
        status: "bounced",
        permanent: true,
        reason: "The email could not be delivered: “No such user.”",
      },
    },
    {
      event: { type: "email.bounced", data: { ...sent, bounce: { type: "Transient" } } },
      update: { status: "bounced", permanent: false, reason: "The email could not be delivered." },
    },
    {
      event: { type: "email.suppressed", data: sent },
      update: { status: "bounced", permanent: true },
    },
    {
      event: { type: "email.failed", data: { ...sent, failed: { reason: "reached_daily_quota" } } },
      update: {
        status: "failed",
        reason: "Resend could not send this email: “reached daily quota”",
      },
    },
    { event: { type: "email.complained", data: sent }, update: { status: "complained" } },
  ]
  for (const { event, update } of cases) {
    test(`${String(event.type)} becomes ${String(update.status)}`, async () => {
      const { deliver, updates } = await setup()
      expect(await deliver(event)).toMatchObject({ status: "processed", eventType: event.type })
      expect(updates).toEqual([
        expect.objectContaining({
          workspaceId: "ws",
          connectionId: "conn",
          emailMessageId: ROW_ID,
          providerMessageId: "re-1",
          ...update,
        }),
      ])
    })
  }

  test("news about other emails of the account, and news nobody needs", async () => {
    const { deliver, updates } = await setup()
    for (const event of [
      { type: "email.delivered", data: { email_id: "re-2" } },
      { type: "email.delivered", data: { email_id: "re-2", tags: { crm_message: "'; --" } } },
      { type: "email.opened", data: sent },
      { type: "email.sent", data: sent },
      { type: "domain.updated", data: { id: "d1" } },
      { type: 7 },
      "text",
      null,
    ]) {
      expect(await deliver(event)).toMatchObject({ status: "ignored" })
    }
    expect(updates).toHaveLength(0)
  })
})

describe("email/resend: replies", () => {
  const metadata = {
    email_id: "in-1",
    created_at: "2026-03-01T10:00:00.000Z",
    from: "joerg@example.org",
    to: ["sales@example.test", "not an address"],
    cc: ["Bob <bob@example.org>"],
    bcc: [],
    received_for: ["sales@example.test"],
    message_id: "<CAF+Reply@mail.example.org>",
    subject: "Re: Budget",
    attachments: [
      {
        id: "a1",
        filename: "plan.pdf",
        content_type: "application/pdf",
        content_disposition: "attachment",
        content_id: null,
      },
      {
        id: "a2",
        filename: null,
        content_type: "image/png",
        content_disposition: "inline",
        content_id: "<logo@example.org>",
      },
    ],
  }
  const full = {
    html: "<p>Good.</p>",
    text: "Good.",
    headers: {
      From: "=?UTF-8?Q?J=C3=B6rg?= <joerg@example.org>",
      "Reply-To": '"Jörg, private" <private@example.org>',
      "In-Reply-To": "<re-1@mail.resend.test>",
      References: "<root@example.test> <out-2@example.test> <re-1@mail.resend.test>",
    },
  }
  const event = (changes: Record<string, unknown> = {}) => ({
    type: "email.received",
    created_at: "2026-03-01T10:00:01.000Z",
    data: { ...metadata, ...changes },
  })

  test("the body and headers are fetched and handed over", async () => {
    const { deliver, inbound } = await setup({ received: { "in-1": full } })
    expect(await deliver(event())).toMatchObject({ status: "processed" })
    expect(inbound).toHaveLength(1)
    expect(inbound[0]).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      providerId: "resend",
      providerMessageId: "in-1",
      messageId: "CAF+Reply@mail.example.org",
      inReplyTo: "re-1@mail.resend.test",
      references: ["root@example.test", "out-2@example.test", "re-1@mail.resend.test"],
      subject: "Re: Budget",
      from: { address: "joerg@example.org", name: "Jörg" },
      to: [{ address: "sales@example.test", name: null }],
      cc: [{ address: "bob@example.org", name: "Bob" }],
      bcc: [],
      replyTo: { address: "private@example.org", name: "Jörg, private" },
      bodyText: "Good.",
      bodyHtml: "<p>Good.</p>",
      attachments: [
        {
          fileName: "plan.pdf",
          mimeType: "application/pdf",
          contentId: null,
          isInline: false,
        },
        {
          fileName: "attachment",
          mimeType: "image/png",
          contentId: "logo@example.org",
          isInline: false,
        },
      ],
      receivedAt: new Date("2026-03-01T10:00:00.000Z"),
    })
    expect(() => inboundEmailMessageSchema.parse(inbound[0])).not.toThrow()
  })

  test("only a picture the text shows counts as part of the text", async () => {
    const shown = { ...full, html: '<p>Good. <img src="cid:logo@example.org"></p>' }
    const { deliver, inbound } = await setup({ received: { "in-1": shown } })
    await deliver(event())
    expect(inbound[0]?.attachments?.map((file) => file.isInline)).toEqual([false, true])
  })

  test("files are fetched after the email is stored, and only when somebody asks", async () => {
    const { deliver, files, server } = await setup({
      received: { "in-1": full },
      receivedFiles: { "in-1": [{ id: "a1", content: new TextEncoder().encode("%PDF") }] },
    })
    await deliver(event())
    const paths = () => server.requests.map((request) => request.path)
    expect(paths().filter((path) => path.includes("attachments"))).toEqual([])
    expect(files[0]).toMatchObject({ workspaceId: "ws", messageId: "row-1" })
    const [plan, logo] = files[0]?.files ?? []
    expect(plan).toMatchObject({ fileName: "plan.pdf", mimeType: "application/pdf" })
    expect(new TextDecoder().decode((await plan!.load(100))!)).toBe("%PDF")
    expect(await plan!.load(3)).toBeNull()
    // Resend does not have it any more.
    expect(await logo!.load(100)).toBeNull()
    expect(paths().filter((path) => path.includes("/attachments"))).toHaveLength(1)
  })

  test("files that could not be fetched yet make Resend deliver once more", async () => {
    const { deliver, inbound, answer } = await setup({ received: { "in-1": full } })
    answer.missing = 1
    await expect(deliver(event())).rejects.toThrow(
      "An email arrived, but some of its files could not be fetched from Resend yet.",
    )
    expect(inbound).toHaveLength(1)
  })

  test("oversized and broken values are cut or dropped, never refused", async () => {
    const references = Array.from({ length: 400 }, (_, i) => `<m${i}@example.org>`).join(" ")
    const { deliver, inbound } = await setup({
      received: {
        "in-1": {
          html: "x".repeat(2_100_000),
          text: "y".repeat(1_100_000),
          headers: { References: references },
        },
      },
    })
    await deliver(
      event({
        created_at: "yesterday",
        message_id: null,
        subject: "s".repeat(3000),
        attachments: null,
      }),
    )
    expect(() => inboundEmailMessageSchema.parse(inbound[0])).not.toThrow()
    expect(inbound[0]).toMatchObject({
      messageId: "in-1@resend.invalid",
      receivedAt: null,
      from: { address: "joerg@example.org", name: null },
    })
    expect(inbound[0]?.references).toHaveLength(200)
    expect(inbound[0]?.references?.at(-1)).toBe("m399@example.org")
  })

  test("a line break hidden in an encoded subject or file name does not survive", async () => {
    const hidden = "=?UTF-8?Q?Offer=0D=0ABcc:_all@example.org?="
    const { deliver, inbound } = await setup({
      received: { "in-1": { ...full, headers: { From: `${hidden} <joerg@example.org>` } } },
    })
    await deliver(event({ subject: hidden, attachments: [{ filename: hidden }] }))
    expect(inbound[0]).toMatchObject({
      subject: "Offer Bcc: all@example.org",
      from: { name: "Offer Bcc: all@example.org" },
      attachments: [{ fileName: "Offer Bcc: all@example.org" }],
    })
  })

  test("mail for another domain of the account is not even fetched", async () => {
    const { deliver, inbound, server } = await setup({ received: { "in-1": full } })
    const other = { to: ["hr@other.test"], cc: [], received_for: ["hr@other.test"] }
    expect(await deliver(event(other))).toMatchObject({
      status: "ignored",
      detail: "addressed to another domain",
    })
    expect(server.requests).toHaveLength(0)
    expect(inbound).toHaveLength(0)
  })

  test("replies to a separate reply address count, our own copies do not", async () => {
    const { deliver, inbound } = await setup({
      received: { "in-1": full, "in-2": { ...full, headers: { From: config.fromAddress } } },
    })
    await deliver(event({ to: ["x@replies.test"], cc: [], received_for: [] }), {
      config: { ...config, replyToAddress: "inbox@replies.test" },
    })
    expect(inbound).toHaveLength(1)
    expect(await deliver(event({ email_id: "in-2" }))).toMatchObject({ status: "ignored" })
    expect(inbound).toHaveLength(1)
  })

  test("a key that may only send fails loudly, so the reply is tried again later", async () => {
    const { deliver } = await setup({ received: { "in-1": full }, secret: "re_sending" })
    await expect(deliver(event())).rejects.toThrow(
      "An email arrived, but this Resend API key may only send. Replace it with one that has full access.",
    )
  })

  test("nothing is fetched for a connection that was disconnected", async () => {
    const { deliver, server } = await setup({ received: { "in-1": full } })
    expect(await deliver(event(), { readSecret: async () => null })).toMatchObject({
      status: "ignored",
    })
    expect(server.requests).toHaveLength(0)
  })
})
