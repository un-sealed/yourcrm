import {
  defineIntegrationProvider,
  IntegrationProviderError,
  type IntegrationWebhookDelivery,
} from "@unsealed-crm/integrations"
import {
  createResendClient,
  formatMailbox,
  ResendApiError,
  singleLine,
  type ResendClient,
  type ResendReceivedAttachment,
  type ResendReceivedEmail,
} from "@unsealed-crm/mailer"
import { z } from "zod"
import { decodeEmailHeaderText } from "../mime-words"
import { receivedEmailAddressSchema, type EmailDeliveryUpdateInput } from "../schemas"
import { normalizeEmailMessageId, parseEmailReferenceChain } from "../threading"
import { EMAIL_OUTCOME_UNKNOWN, EmailTransportError } from "../transport-error"
import type { EmailProvider, EmailProviderHandlers, EmailTransportAddress } from "../types"
import {
  ADMIN_CAN_FIX,
  EMAIL_SENDER_CONFIG_FIELDS,
  emailDomainOf,
  emailSenderConfigShape,
  refusalInTheirWords,
  withoutBlankSettings,
} from "./config"

/**
 * Email through the workspace's own Resend account (spec 14-email).
 *
 * Sending, delivery news and replies. The last two come through one webhook,
 * signed with Svix, which an admin adds at Resend by hand.
 *
 * THREADING. Resend gives every email a Message-ID of its own and ignores
 * ours. Ours still goes out, as the last entry of `References`, and a reply
 * carries that header along. This is how a reply finds its conversation
 * although we never see the id it answers.
 */

export const RESEND_EMAIL_PROVIDER_ID = "resend"

/** Carries our message id through Resend and back in its webhooks. */
const MESSAGE_TAG = "crm_message"
const MESSAGE_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

/** Resend's own address for tests. It accepts everything and nobody reads it. */
const TEST_RECIPIENT = "delivered@resend.dev"

/** What `inboundEmailMessageSchema` takes. Longer values are cut, not refused. */
const MAX_HTML = 2_000_000
const MAX_TEXT = 1_000_000
const MAX_RECIPIENTS = 200
const MAX_REFERENCES = 200
const MAX_ATTACHMENTS = 50

export const resendEmailConfigSchema = z.object(emailSenderConfigShape)

export type ResendEmailConfig = z.infer<typeof resendEmailConfigSchema>

export type ResendEmailProviderOptions = {
  handlers: EmailProviderHandlers
  /** Replaced in tests: the real service is never contacted by one. */
  createClient?: (options: { apiKey: string }) => ResendClient
  now?: () => Date
}

export function createResendEmailProvider(options: ResendEmailProviderOptions): EmailProvider {
  const now = options.now ?? (() => new Date())
  const clientFor = (secret: string | null) =>
    (options.createClient ?? createResendClient)({ apiKey: (secret ?? "").trim() })
  const parseConfig = (config: unknown) =>
    resendEmailConfigSchema.parse(withoutBlankSettings(config))

  /**
   * Whether the key works and may send from the domain. A key that may only
   * send cannot read the list of domains, and a domain can be in a state
   * between "new" and "verified". Then only a real email gives the answer.
   */
  async function verify(config: ResendEmailConfig, secret: string | null) {
    const client = clientFor(secret)
    const domain = emailDomainOf(config.fromAddress)
    try {
      const found = (await client.listDomains()).find((entry) => entry.name === domain)
      if (!found) {
        throw new IntegrationProviderError(
          `${domain} is not set up in this Resend account. Add the domain at Resend and verify it, then connect again.`,
        )
      }
      if (found.status === "verified" && found.sending !== false) return { canReceive: true }
      await sendTest(client, config)
      return { canReceive: true }
    } catch (error) {
      if (!(error instanceof ResendApiError) || error.kind !== "restricted") throw error
      await sendTest(client, config)
      return { canReceive: false }
    }
  }

  async function sendTest(client: ResendClient, config: ResendEmailConfig): Promise<void> {
    await client.sendEmail({
      from: formatMailbox({ address: config.fromAddress, name: config.fromName ?? null }),
      to: [TEST_RECIPIENT],
      subject: "Connection test",
      text: "This is an automatic test. Nothing needs to be done.",
    })
  }

  async function receive(
    delivery: IntegrationWebhookDelivery,
    data: z.infer<typeof receivedDataSchema>,
  ): Promise<{ status: "processed" | "ignored"; detail?: string }> {
    const config = parseConfig(delivery.config)
    // The webhook reports for the whole account. Mail to its other domains
    // is none of this workspace's business.
    const ourDomains = new Set(
      [config.fromAddress, config.replyToAddress].flatMap((entry) =>
        entry ? [emailDomainOf(entry)] : [],
      ),
    )
    const addressedTo = [...data.to, ...data.cc, ...data.bcc, ...data.received_for]
    const isOurs = addressedTo.some((entry) => {
      const address = receivedAddress(entry)?.address
      return address !== undefined && ourDomains.has(emailDomainOf(address))
    })
    if (!isOurs) return { status: "ignored", detail: "addressed to another domain" }

    const secret = await delivery.readSecret()
    if (secret === null) return { status: "ignored", detail: "the connection has no API key" }
    let email: ResendReceivedEmail
    try {
      email = await clientFor(secret).getReceivedEmail(data.email_id)
    } catch (error) {
      throw new IntegrationProviderError(describeReceiveFailure(error), { cause: error })
    }

    // The webhook has the bare address, the header has the name as well.
    const from = receivedAddress(email.headers.from) ?? receivedAddress(data.from)
    if (!from) return { status: "ignored", detail: "no readable sender" }
    if (from.address === config.fromAddress) {
      // A copy of something sent from here, not an answer to it.
      return { status: "ignored", detail: "sent from this address itself" }
    }

    const files = data.attachments.slice(0, MAX_ATTACHMENTS).map((attachment) => {
      const contentId = normalizeEmailMessageId(attachment.content_id)?.slice(0, 255) ?? null
      const mimeType = attachment.content_type?.slice(0, 128) ?? null
      return {
        id: attachment.id ?? null,
        fileName: headerText(attachment.filename)?.slice(0, 255) ?? "attachment",
        mimeType,
        contentId,
        // Apple Mail calls every file "inline". Only a picture the text shows really is.
        isInline:
          attachment.content_disposition === "inline" &&
          contentId !== null &&
          mimeType?.startsWith("image/") === true &&
          email.html?.includes(`cid:${contentId}`) === true,
      }
    })
    const { messageId } = await options.handlers.onInboundEmail({
      workspaceId: delivery.workspaceId,
      connectionId: delivery.connectionId,
      providerId: delivery.providerId,
      providerMessageId: data.email_id,
      messageId:
        normalizeEmailMessageId(data.message_id ?? email.headers["message-id"]) ??
        `${data.email_id}@${RESEND_EMAIL_PROVIDER_ID}.invalid`,
      inReplyTo: parseEmailReferenceChain(email.headers["in-reply-to"])[0] ?? null,
      references: parseEmailReferenceChain(email.headers.references).slice(-MAX_REFERENCES),
      subject: headerText(data.subject)?.slice(0, 998) ?? null,
      from,
      to: receivedAddresses(data.to),
      cc: receivedAddresses(data.cc),
      bcc: receivedAddresses(data.bcc),
      replyTo: receivedAddress(email.headers["reply-to"]),
      bodyText: email.text?.slice(0, MAX_TEXT) ?? null,
      bodyHtml: email.html?.slice(0, MAX_HTML) ?? null,
      attachments: files.map(({ fileName, mimeType, contentId, isInline }) => ({
        fileName,
        mimeType,
        contentId,
        isInline,
      })),
      receivedAt: dateOf(data.created_at),
    })

    const load = attachmentLoader(clientFor(secret), data.email_id)
    const { missing, cause } = await options.handlers.onInboundFiles({
      workspaceId: delivery.workspaceId,
      messageId,
      files: files.map(({ id, fileName, mimeType, contentId }) => ({
        fileName,
        mimeType,
        contentId,
        load: (maxBytes) => load(id, maxBytes),
      })),
    })
    if (missing > 0) {
      // The email is stored. Failing the delivery makes Resend send it again later, and then
      // only these files are fetched.
      throw new IntegrationProviderError(
        "An email arrived, but some of its files could not be fetched from Resend yet.",
        { cause },
      )
    }
    return { status: "processed" }
  }

  return defineIntegrationProvider<EmailProvider>({
    id: RESEND_EMAIL_PROVIDER_ID,
    displayName: "Resend",
    description:
      "Send from your own domain with your Resend account, see what was delivered, and get replies here.",
    category: "email",
    capabilities: ["email.send", "email.receive"],
    authKind: "api_key",
    configSchema: { parse: parseConfig },
    configFields: EMAIL_SENDER_CONFIG_FIELDS,
    secretLabel: "API key",
    secretHelp: "Create it at Resend. Choose full access if replies should arrive here.",
    docsUrl: "https://resend.com/docs",
    idempotentSends: true,

    connect: async ({ config, secret }) => {
      const settings = parseConfig(config)
      try {
        const { canReceive } = await verify(settings, secret)
        return {
          externalAccountId: settings.fromAddress,
          scopes: canReceive ? ["email.send", "email.receive"] : ["email.send"],
        }
      } catch (error) {
        throw toConnectError(error, settings)
      }
    },

    // The key is deleted on our side. Only its owner can switch it off at Resend.
    disconnect: async () => undefined,

    healthCheck: async ({ config, secret }) => {
      const settings = parseConfig(config)
      const domain = emailDomainOf(settings.fromAddress)
      try {
        const found = (await clientFor(secret).listDomains()).find((entry) => entry.name === domain)
        if (found?.status === "verified" && found.sending !== false) return { status: "connected" }
        if (found?.status === "temporary_failure") {
          return {
            status: "connected",
            message: `Resend cannot find the DNS records of ${domain} at the moment. Check them soon, or sending will stop.`,
          }
        }
        return {
          status: "error",
          message: `${domain} is not verified at Resend. Check the domain there.`,
        }
      } catch (error) {
        if (error instanceof ResendApiError) {
          // Resend knows this key. That it may only send is no fault, and
          // neither is a busy or used up account: nothing here has to change.
          if (["restricted", "rate_limit", "quota"].includes(error.kind)) {
            return { status: "connected" }
          }
        }
        return { status: "error", message: toConnectError(error, settings).message }
      }
    },

    async sendEmail(input, ctx) {
      const references = [...input.referenceIds, input.messageId]
      try {
        const { id } = await clientFor(ctx.secret).sendEmail(
          {
            from: formatSender(input.from),
            to: input.to.map(formatSender),
            cc: input.cc.map(formatSender),
            bcc: input.bcc.map(formatSender),
            replyTo: input.replyTo ? formatSender(input.replyTo) : null,
            subject: input.subject,
            html: input.bodyHtml,
            text: input.bodyText,
            headers: {
              ...input.headers,
              ...(input.inReplyTo ? { "In-Reply-To": `<${input.inReplyTo}>` } : {}),
              References: references.map((entry) => `<${entry}>`).join(" "),
            },
            tags: input.emailMessageId ? { [MESSAGE_TAG]: input.emailMessageId } : undefined,
            attachments: input.attachments?.map((attachment) => ({ ...attachment })),
          },
          { idempotencyKey: input.idempotencyKey },
        )
        return { providerMessageId: id, status: "sent", sentAt: now() }
      } catch (error) {
        throw toTransportError(error, input.from.address)
      }
    },

    webhook: {
      scheme: "svix",
      eventIdHeader: "svix-id",
      extractEventType: (payload) => webhookSchema.safeParse(payload).data?.type ?? null,
      setupHelp:
        "At Resend, add a webhook with this address and all email events. Then enter its signing secret here, which starts with whsec_. Replies arrive once receiving is switched on for your domain at Resend.",
      handle: async (delivery) => {
        const event = webhookSchema.safeParse(delivery.payload).data
        if (!event) return { status: "ignored", detail: "not an event of Resend" }
        const eventType = event.type

        if (eventType === "email.received") {
          const data = receivedDataSchema.safeParse(event.data).data
          if (!data) return { status: "ignored", eventType, detail: "unknown form" }
          return { eventType, ...(await receive(delivery, data)) }
        }

        const news = deliveryNews(eventType, event.data)
        if (!news) return { status: "ignored", eventType, detail: "nothing to record" }
        const { email_id, tags } = sentDataSchema.safeParse(event.data).data ?? {}
        const emailMessageId = tags?.[MESSAGE_TAG]
        if (!emailMessageId || !MESSAGE_ID.test(emailMessageId)) {
          return { status: "ignored", eventType, detail: "not sent from here" }
        }
        const { status, detail } = await options.handlers.onDeliveryUpdate({
          workspaceId: delivery.workspaceId,
          connectionId: delivery.connectionId,
          emailMessageId,
          providerMessageId: email_id,
          ...news,
        })
        return { status: status === "updated" ? "processed" : "ignored", eventType, detail }
      },
    },
  })
}

/* ------------------------------ webhooks ------------------------------ */

const webhookSchema = z.object({ type: z.string().max(128), data: z.unknown() })

const sentDataSchema = z.object({
  email_id: z.string().max(255).optional(),
  tags: z.record(z.string(), z.string()).optional(),
})

const reasonSchema = z.object({
  bounce: z.object({ type: z.string().optional(), message: z.string().optional() }).optional(),
  failed: z.object({ reason: z.string().optional() }).optional(),
})

const addressList = z
  .array(z.string())
  .nullish()
  .transform((list) => list ?? [])

/** Asks for the links only when a file is really needed, and once for all of them. */
function attachmentLoader(client: ResendClient, emailId: string) {
  let listed: Promise<ResendReceivedAttachment[]> | undefined
  return async (id: string | null, maxBytes: number): Promise<Uint8Array | null> => {
    const attachment = (await (listed ??= client.listReceivedAttachments(emailId))).find(
      (entry) => entry.id === id,
    )
    // Gone at Resend, or too large: asking again would not change that.
    if (!attachment || (attachment.sizeBytes ?? 0) > maxBytes) return null
    return client.downloadReceivedAttachment(attachment.downloadUrl, maxBytes)
  }
}

/** Metadata only. Bodies, headers and files have to be fetched with `email_id`. */
const receivedDataSchema = z.object({
  email_id: z.string().min(1).max(255),
  created_at: z.string().nullish(),
  from: z.string(),
  to: addressList,
  cc: addressList,
  bcc: addressList,
  received_for: addressList,
  message_id: z.string().nullish(),
  subject: z.string().nullish(),
  attachments: z
    .array(
      z.object({
        id: z.string().nullish(),
        filename: z.string().nullish(),
        content_type: z.string().nullish(),
        content_disposition: z.string().nullish(),
        content_id: z.string().nullish(),
      }),
    )
    .nullish()
    .transform((list) => list ?? []),
})

/** Null for events that change nothing for us, such as "sent" or "opened". */
function deliveryNews(
  eventType: string,
  data: unknown,
): Pick<EmailDeliveryUpdateInput, "status" | "permanent" | "reason"> | null {
  const { bounce, failed } = reasonSchema.safeParse(data).data ?? {}
  switch (eventType) {
    case "email.delivered":
      return { status: "delivered" }
    case "email.bounced":
      return {
        status: "bounced",
        permanent: bounce?.type === "Permanent",
        reason: refusalInTheirWords("The email could not be delivered", bounce?.message),
      }
    case "email.suppressed":
      return {
        status: "bounced",
        permanent: true,
        reason:
          "Resend did not send this email, because an earlier one to this address bounced or was marked as spam.",
      }
    case "email.failed":
      return {
        status: "failed",
        reason: refusalInTheirWords(
          "Resend could not send this email",
          failed?.reason?.replaceAll("_", " "),
        ),
      }
    case "email.complained":
      return { status: "complained", reason: "The recipient marked this email as spam." }
    default:
      return null
  }
}

/** Readable text on one line. Encoded words can hide line breaks, so those go last. */
function headerText(value: string | null | undefined): string | null {
  return singleLine(decodeEmailHeaderText(value ?? "")) || null
}

function receivedAddress(value: string | null | undefined): EmailTransportAddress | null {
  const text = singleLine(value ?? "")
  const named = /^(.*?)<([^<>]+)>$/.exec(text)
  const name = (named?.[1] ?? "")
    .trim()
    .replace(/^"(.*)"$/, (_, quoted: string) => quoted.replace(/\\(.)/g, "$1"))
  const parsed = receivedEmailAddressSchema.safeParse({
    address: named?.[2] ?? text,
    name: headerText(name)?.slice(0, 255) ?? null,
  })
  return parsed.data ?? null
}

function receivedAddresses(values: readonly string[]): EmailTransportAddress[] {
  return values
    .slice(0, MAX_RECIPIENTS)
    .map(receivedAddress)
    .filter((entry) => entry !== null)
}

function dateOf(value: string | null | undefined): Date | null {
  const date = new Date(value ?? "")
  return Number.isNaN(date.getTime()) ? null : date
}

/* ------------------------------- words -------------------------------- */

function formatSender(address: EmailTransportAddress): string {
  return formatMailbox({ address: address.address, name: address.name?.trim() || null })
}

function toConnectError(error: unknown, config: ResendEmailConfig): IntegrationProviderError {
  if (error instanceof IntegrationProviderError) return error
  return new IntegrationProviderError(describeConnectFailure(error, config), { cause: error })
}

function describeConnectFailure(error: unknown, config: ResendEmailConfig): string {
  switch (error instanceof ResendApiError ? error.kind : "unavailable") {
    case "key":
    case "restricted":
      return "Resend did not accept this API key. Copy it again from Resend."
    case "sender":
      return `Resend does not allow sending from ${emailDomainOf(config.fromAddress)} yet. Verify the domain at Resend, then connect again.`
    case "quota":
      return "This Resend account has used up its sending limit. Raise the limit at Resend or try again tomorrow."
    case "invalid":
      return refusalInTheirWords("Resend refused a test email", (error as ResendApiError).detail)
    default:
      return "Resend could not be reached. Try again in a few minutes."
  }
}

function describeReceiveFailure(error: unknown): string {
  const kind = error instanceof ResendApiError ? error.kind : "unavailable"
  if (kind === "restricted") {
    return "An email arrived, but this Resend API key may only send. Replace it with one that has full access."
  }
  if (kind === "key") return "An email arrived, but Resend did not accept the API key."
  return "An email arrived, but Resend did not hand it over."
}

/** What the person who wrote the email gets to read. They may not be an admin. */
function toTransportError(error: unknown, fromAddress: string): EmailTransportError {
  if (!(error instanceof ResendApiError)) {
    return new EmailTransportError("This email could not be sent as it is.", { cause: error })
  }
  const message = ((): string => {
    if (error.maybeDelivered) return EMAIL_OUTCOME_UNKNOWN
    switch (error.kind) {
      case "key":
      case "restricted":
        return `Resend did not accept the saved API key. ${ADMIN_CAN_FIX}`
      case "sender":
        return `Resend does not allow sending from ${fromAddress}. An admin can check the domain at Resend.`
      case "invalid":
        return refusalInTheirWords("Resend refused this email", error.detail)
      case "rate_limit":
        return "Too many emails are going out at once. Try again in a minute."
      case "quota":
        return error.retryable
          ? "The daily sending limit at Resend is used up. Try again tomorrow."
          : "The monthly sending limit at Resend is used up. An admin can raise it at Resend."
      case "unavailable":
        return "Resend could not be reached. Try again in a few minutes."
    }
  })()
  return new EmailTransportError(message, {
    retryable: error.retryable,
    retryAfterSeconds: error.retryAfterSeconds,
    maybeSent: error.maybeDelivered,
    cause: error,
  })
}
