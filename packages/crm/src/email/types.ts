import type { ServiceContext } from "../index"
import type { IntegrationProviderPort } from "../integrations"
import type { AuditWriter, EventEmitter } from "../ports"
import type { EmailDeliveryUpdateInput, InboundEmailMessageInput } from "./schemas"
import type { EmailThreadLookupPort } from "./threading"

/**
 * Email module ports (spec 14-email, P0).
 *
 * `@unsealed-crm/crm` has no database dependency, so the service talks to the
 * structural stores below; `apps/api/src/routes/modules/email.ts` adapts
 * `packages/database/src/repositories/email-repository.ts` to them and the
 * hermetic tests satisfy them with in-memory fakes. Same pattern as the
 * `people` reference module.
 *
 * HOW THIS MODULE REACHES A PROVIDER
 * ----------------------------------
 * It does not import the integrations service, and it never reads a
 * credential itself. Three narrow ports keep the secret path exactly one
 * hop long:
 *
 *   EmailConnectionStore  -> which connection do we send through?
 *   EmailSecretReader     -> the decrypted API key, for the duration of one
 *                            `sendEmail()` call (backed by
 *                            `readCredentialSecret()` in the composition
 *                            root; the value is never persisted, logged or
 *                            returned)
 *   EmailTransportCatalog -> the provider adapter that actually sends
 *
 * Every email provider (`./providers/`, and `console-email-provider.ts` for
 * development) implements both `IntegrationProviderPort` (lifecycle +
 * inbound webhook) and `EmailTransportPort` (outbound), so one registered
 * object covers the whole round trip: {@link EmailProvider}.
 */

/* ------------------------------- records ------------------------------ */

/** Pass-through record: inputs are zod-validated, outputs flow to envelopes. */
export type EmailThreadRecord = Record<string, unknown> & {
  id: string
  workspaceId: string
}

export type EmailMessageRecord = Record<string, unknown> & {
  id: string
  workspaceId: string
  threadId: string
}

export type EmailParticipantRecord = Record<string, unknown> & {
  id: string
  role: string
  address: string
}

export type EmailAttachmentRecord = Record<string, unknown> & {
  id: string
  fileName: string
}

export type EmailMessageDetail = {
  message: EmailMessageRecord
  participants: EmailParticipantRecord[]
  attachments: EmailAttachmentRecord[]
}

export type EmailThreadDetail = {
  thread: EmailThreadRecord
  messages: EmailMessageDetail[]
}

export type EmailThreadListQuery = {
  limit?: number
  cursor?: string
  order?: "asc" | "desc"
  query?: string
  status?: string
  personId?: string
  companyId?: string
  dealId?: string
}

export type EmailThreadListResult = {
  data: EmailThreadRecord[]
  pagination: { nextCursor: string | null; limit: number }
}

/* -------------------------------- stores ------------------------------ */

/**
 * Thread persistence. Extends `EmailThreadLookupPort` so the threading
 * resolver can be handed the store directly.
 */
export type EmailThreadStore = EmailThreadLookupPort & {
  list(workspaceId: string, query: EmailThreadListQuery): Promise<EmailThreadListResult>
  findById(workspaceId: string, id: string): Promise<EmailThreadRecord | null>
  findWithMessages(workspaceId: string, id: string): Promise<EmailThreadDetail | null>
  create(
    workspaceId: string,
    input: Record<string, unknown>,
    actorId?: string,
  ): Promise<EmailThreadRecord>
  update(
    workspaceId: string,
    id: string,
    patch: Record<string, unknown>,
    actorId?: string,
  ): Promise<EmailThreadRecord | null>
  /** Recompute message_count and roll last_message_at forward. */
  refreshCounters(
    workspaceId: string,
    threadId: string,
    lastMessageAt: Date,
  ): Promise<EmailThreadRecord | null>
  softDelete(workspaceId: string, id: string, actorId?: string): Promise<void>
}

export type EmailMessageStore = {
  create(
    workspaceId: string,
    input: Record<string, unknown>,
    actorId?: string,
  ): Promise<EmailMessageDetail>
  /**
   * With `onlyIfStatus` the change is made in one step with the check, and
   * the answer is null when somebody else has moved the email on.
   */
  update(
    workspaceId: string,
    id: string,
    patch: Record<string, unknown>,
    actorId?: string,
    onlyIfStatus?: readonly string[],
  ): Promise<EmailMessageRecord | null>
  findById(workspaceId: string, id: string): Promise<EmailMessageRecord | null>
  /** Idempotency probe for webhook re-delivery, on the normalised Message-ID. */
  findByMessageId(workspaceId: string, messageId: string): Promise<EmailMessageRecord | null>
  findWithDetail(workspaceId: string, id: string): Promise<EmailMessageDetail | null>
  /** Puts a stored file behind an attachment that was known by name only. */
  attachFile(
    workspaceId: string,
    attachmentId: string,
    file: { fileId: string; mimeType: string | null; sizeBytes: number },
  ): Promise<boolean>
}

/* ------------------------------ transport ----------------------------- */

/** The email connection a send goes out on. Carries no secret. */
export type EmailOutboundConnectionRecord = {
  id: string
  providerId: string
  /** Non-secret provider settings (from address, reply-to domain, …). */
  config: Record<string, unknown>
}

export type EmailConnectionStore = {
  /**
   * The email-capable connection to send through. With a `connectionId` it
   * resolves that one (and only when it belongs to the workspace); without,
   * the workspace's default connected email integration.
   */
  findSendable(
    workspaceId: string,
    connectionId?: string | null,
  ): Promise<EmailOutboundConnectionRecord | null>
}

export type EmailSecretReader = {
  /**
   * Decrypted provider API key, in memory for one call only. Backed by
   * `readCredentialSecret()`. Never persist, log or return the value.
   */
  readApiKey(workspaceId: string, connectionId: string): Promise<string | null>
}

export type EmailTransportAddress = {
  address: string
  name?: string | null
}

/** A file that travels with an email, or an image its HTML shows with `cid:`. */
export type EmailTransportAttachment = {
  fileName: string
  contentType: string
  content: Uint8Array
  contentId?: string | null
}

/** What the adapter is asked to put on the wire. Message-IDs have no angle brackets. */
export type EmailTransportSendInput = {
  /**
   * Our Message-ID for this send. A provider that assigns its own must put
   * this one into `References`, because a reply carries those along and that
   * is how it finds its conversation.
   */
  messageId: string
  inReplyTo: string | null
  /** The conversation so far, oldest first, ending with `inReplyTo`. */
  referenceIds: string[]
  subject: string
  from: EmailTransportAddress
  to: EmailTransportAddress[]
  cc: EmailTransportAddress[]
  bcc: EmailTransportAddress[]
  replyTo: EmailTransportAddress | null
  bodyText: string
  bodyHtml: string | null
  /** Extra headers, such as `List-Unsubscribe`. */
  headers?: Readonly<Record<string, string>>
  attachments?: readonly EmailTransportAttachment[]
  /** The id of our `email_messages` row, which a provider can hand back in its webhooks. */
  emailMessageId?: string
  /** The same for every try of this one email. Only some providers can use it. */
  idempotencyKey?: string
}

/**
 * Runtime handle for one send. Mirrors `IntegrationProviderRuntimeContext`:
 * `secret` is live for this call only.
 */
export type EmailTransportContext = {
  workspaceId: string
  connectionId: string
  config: Record<string, unknown>
  secret: string | null
}

export type EmailTransportSendResult = {
  /** Provider-side id, recorded on the message. Null when not issued yet. */
  providerMessageId?: string | null
  /** `queued` when the provider accepted it for later delivery. */
  status?: "sent" | "queued"
  sentAt?: Date | null
  /** Recipients the provider refused at once, while it took the email for the others. */
  rejected?: readonly string[]
}

/** Outbound half of an email provider adapter. Throw `EmailTransportError` to fail. */
export type EmailTransportPort = {
  readonly id: string
  /**
   * The provider recognises a repeated `idempotencyKey` for a day, so an
   * interrupted send can be tried again without a second email.
   */
  readonly idempotentSends?: boolean
  sendEmail(
    input: EmailTransportSendInput,
    ctx: EmailTransportContext,
  ): Promise<EmailTransportSendResult>
}

/** Lifecycle, webhook and sending on one object, as the connector registry holds it. */
export type EmailProvider = IntegrationProviderPort & EmailTransportPort

/** A file of a received email that is still at the provider. */
export type InboundEmailFile = {
  /** Name and content id as given to `onInboundEmail`, which is how the two are matched. */
  fileName: string
  contentId: string | null
  mimeType: string | null
  /** Null when it is larger than `maxBytes`. Throws when it cannot be had right now. */
  load: (maxBytes: number) => Promise<Uint8Array | null>
}

export type InboundEmailFiles = {
  workspaceId: string
  /** What `onInboundEmail` answered. */
  messageId: string
  files: readonly InboundEmailFile[]
}

/**
 * What a provider calls when its verified webhook brings news. All are
 * methods of the email service.
 */
export type EmailProviderHandlers = {
  onInboundEmail: (input: InboundEmailMessageInput) => Promise<{ messageId: string }>
  /**
   * The files of an email that is stored already. May be called again for the
   * same email: then only the files that are still missing are fetched.
   */
  onInboundFiles: (input: InboundEmailFiles) => Promise<{ missing: number; cause?: unknown }>
  onDeliveryUpdate: (
    input: EmailDeliveryUpdateInput,
  ) => Promise<{ status: "updated" | "ignored"; detail?: string }>
}

/** Read side of the transport registry, keyed by provider id. */
export type EmailTransportCatalogPort = {
  get(providerId: string): EmailTransportPort | null
}

/** Wrap a fixed adapter list as a catalogue (tests, static wiring). */
export function createEmailTransportCatalog(
  transports: readonly EmailTransportPort[],
): EmailTransportCatalogPort {
  const byId = new Map(transports.map((transport) => [transport.id, transport]))
  return { get: (providerId) => byId.get(providerId) ?? null }
}

/* -------------------------------- service ----------------------------- */

/** Structural mirror of `WriteAuditInput` (no database import here). */
export type EmailAuditInput = {
  workspaceId: string
  actorId?: string | null
  action: string
  object: string
  recordId?: string | null
  before?: unknown
  after?: unknown
  correlationId?: string | null
  source?: "user" | "automation" | "ai" | "integration" | "mcp"
}

export type EmailServiceContext = ServiceContext

/** What email needs of `FilesService`. */
export type EmailFilesPort = {
  /**
   * This and `read` throw for a file the caller may not send. A `draft` was
   * chosen for this email: nobody else knows it before the email is stored.
   */
  getForEmail(
    ctx: EmailServiceContext,
    fileId: string,
  ): Promise<{ fileName: string; mimeType: string | null; sizeBytes: number; draft: boolean }>
  read(ctx: EmailServiceContext, fileId: string): Promise<{ content: Uint8Array }>
  /** Called once the email with these drafts is stored: they are files for everybody now. */
  draftsSent(ctx: EmailServiceContext, fileIds: readonly string[]): Promise<void>
  /**
   * Null for a file we do not keep. `attach` links the stored file to its
   * email. False = the email has it already, and this copy is thrown away.
   */
  storeReceived(
    workspaceId: string,
    incoming: Pick<InboundEmailFile, "fileName" | "mimeType" | "load"> & {
      attach: (file: { id: string; mimeType: string | null; sizeBytes: number }) => Promise<boolean>
    },
  ): Promise<unknown>
}

export type EmailServiceDeps = {
  threads: EmailThreadStore
  messages: EmailMessageStore
  connections: EmailConnectionStore
  secrets: EmailSecretReader
  transports: EmailTransportCatalogPort
  audit: AuditWriter<EmailAuditInput>
  events?: EventEmitter
  /** Injectable clock — hermetic tests assert exact timestamps. */
  now?: () => Date
  /**
   * How far back the subject+participant fallback may reach, in days. 0
   * disables the bound. Default 30: long enough for a slow reply thread,
   * short enough that a recurring subject ("Invoice") does not accrete.
   */
  subjectFallbackWindowDays?: number
  /**
   * RFC 5322 Message-ID minted for outbound sends. Injectable so tests are
   * deterministic; the default is `<uuid>@<sender domain>`.
   */
  newMessageId?: (input: { workspaceId: string; fromAddress: string }) => string
  /**
   * The right side of Message-IDs made from an idempotency key: the host of
   * APP_URL. It has to stay the same when a workspace changes its sender
   * between two tries, or the second would not recognise the first.
   */
  messageIdDomain?: string
  /**
   * The stored files (`FilesService`), which decides what the sender may
   * open. Without it an email with attachments is refused instead of leaving
   * without them.
   */
  files?: EmailFilesPort
}
