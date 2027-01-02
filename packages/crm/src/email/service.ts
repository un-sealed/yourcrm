import { randomUUID } from "node:crypto"
import { CommunicationEvents, createEvent, getEventBus } from "@unsealed-crm/events"
import { requirePermission } from "@unsealed-crm/permissions"
import { formatBytes } from "../files/rules"
import { integrationChannelReason, redactIntegrationSecrets, toStorable } from "../integrations"
import { EmailEvents } from "./event-names"
import {
  emailExtraHeaders,
  emailMessageIdForKey,
  emailProviderKey,
  emailRepeatDecision,
  isEmailSettled,
  isEmailUndecided,
  timeOf,
  type EmailSendOptions,
} from "./outgoing"
import { emailDisplayText, emailSnippetOf, sanitizeEmailHtml } from "./sanitize"
import {
  emailDeliveryUpdateSchema,
  emailThreadQuerySchema,
  inboundEmailAttachmentSchema,
  inboundEmailMessageSchema,
  sendEmailMessageSchema,
  updateEmailThreadSchema,
} from "./schemas"
import type { EmailAddressInput, SendEmailMessageInput } from "./schemas"
import {
  emailReplyReferences,
  normalizeEmailAddress,
  normalizeEmailMessageId,
  parseEmailReferenceChain,
  resolveEmailThread,
  type EmailThreadLookupPort,
} from "./threading"
import { EMAIL_OUTCOME_UNKNOWN, EmailTransportError } from "./transport-error"
import type {
  EmailMessageDetail,
  EmailMessageRecord,
  EmailOutboundConnectionRecord,
  EmailServiceContext,
  EmailServiceDeps,
  EmailThreadDetail,
  EmailThreadListResult,
  EmailThreadRecord,
  EmailTransportAddress,
  EmailTransportAttachment,
  EmailTransportPort,
  EmailTransportSendResult,
  InboundEmailFiles,
} from "./types"

/* ------------------------------- errors ------------------------------- */

export class EmailThreadNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`email thread ${id} not found`)
    this.name = "EmailThreadNotFoundError"
  }
}

export class EmailMessageNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`email message ${id} not found`)
    this.name = "EmailMessageNotFoundError"
  }
}

/** No connected email integration to send through. */
export class EmailConnectionUnavailableError extends Error {
  readonly code = "EMAIL_CONNECTION_UNAVAILABLE"
  constructor(connectionId?: string | null) {
    super(
      connectionId
        ? "This email account was disconnected or stopped working. An admin can check it under Integrations."
        : integrationChannelReason("email", "not_connected"),
    )
    this.name = "EmailConnectionUnavailableError"
  }
}

/** This server has no provider for the connection, such as a development one in production. */
export class EmailTransportUnavailableError extends Error {
  readonly code = "EMAIL_CONNECTION_UNAVAILABLE"
  constructor() {
    super("This email account cannot be used here. An admin can connect another one.")
    this.name = "EmailTransportUnavailableError"
  }
}

export class EmailSenderAddressMissingError extends Error {
  readonly code = "VALIDATION_ERROR"
  constructor() {
    super("Choose an address to send from.")
    this.name = "EmailSenderAddressMissingError"
  }
}

/** Anybody in the workspace may write, but only in the name of its own domain. */
export class EmailSenderNotAllowedError extends Error {
  readonly code = "VALIDATION_ERROR"
  constructor(domain: string) {
    super(`This email account can only send from addresses that end in @${domain}.`)
    this.name = "EmailSenderNotAllowedError"
  }
}

/** Better than sending the email without them and letting people think they arrived. */
export class EmailAttachmentsUnavailableError extends Error {
  readonly code = "VALIDATION_ERROR"
  constructor() {
    super("Attachments cannot be sent here. Remove them and send the email again.")
    this.name = "EmailAttachmentsUnavailableError"
  }
}

/**
 * All attachments of one email. Many mail servers stop at 25 MB for the whole
 * email, and attachments grow by a third on the way.
 */
export const MAX_EMAIL_ATTACHMENT_BYTES = 18 * 1024 * 1024

/** What is written down about an attachment that was sent. */
type StoredEmailAttachment = {
  fileId: string
  fileName: string
  mimeType: string | null
  sizeBytes: number
  contentId: string | null
  isInline: boolean
}

/** Mail servers refuse large emails, often with an answer nobody understands. */
export class EmailAttachmentsTooLargeError extends Error {
  readonly code = "VALIDATION_ERROR"
  constructor(sizeBytes: number) {
    super(
      `The attachments are too large for an email (${formatBytes(sizeBytes)}). ` +
        `Together they can have up to ${formatBytes(MAX_EMAIL_ATTACHMENT_BYTES)}.`,
    )
    this.name = "EmailAttachmentsTooLargeError"
  }
}

/**
 * The email did not go out, or nobody knows whether it did (`maybeSent`).
 * `message` is a sentence for the person who wrote it, without credentials.
 */
export class EmailSendFailedError extends Error {
  readonly code = "EMAIL_SEND_FAILED"
  /**
   * Calling again later can help. With `maybeSent` that is only true for a
   * call with an idempotency key, and it is false without one.
   */
  readonly retryable: boolean
  readonly retryAfterSeconds: number | null
  readonly maybeSent: boolean
  constructor(
    message: string,
    options: {
      retryable?: boolean
      retryAfterSeconds?: number | null
      maybeSent?: boolean
      cause?: unknown
    } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = "EmailSendFailedError"
    this.retryable = options.retryable ?? false
    this.retryAfterSeconds = options.retryAfterSeconds ?? null
    this.maybeSent = options.maybeSent ?? false
  }
}

/* ------------------------------ helpers ------------------------------- */

/**
 * True when a conversation was tied to a person, company or deal it was not
 * tied to before. Taking a link away is not "linked".
 */
function isNewThreadLink(before: EmailThreadRecord, after: EmailThreadRecord): boolean {
  return ["personId", "companyId", "dealId"].some((key) => {
    const linked = readStringField(after, key)
    return linked !== null && linked !== readStringField(before, key)
  })
}

function readStringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === "string" && value.length > 0 ? value : null
}

function readStringArrayField(record: Record<string, unknown>, key: string): string[] {
  const value = record[key]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === "string")
}

function toTransportAddress(input: EmailAddressInput): EmailTransportAddress {
  return { address: input.address, name: input.name ?? null }
}

/** Somebody named twice in a list still gets one email, and one row. */
function uniqueAddresses<A extends { address: string }>(addresses: readonly A[]): A[] {
  return [...new Map(addresses.map((entry) => [entry.address, entry])).values()]
}

/** Everybody on a message, as `email_participants` stores them. */
function participantsOf(message: {
  from: EmailTransportAddress
  to: readonly EmailTransportAddress[]
  cc: readonly EmailTransportAddress[]
  bcc: readonly EmailTransportAddress[]
  replyTo?: EmailTransportAddress | null
}) {
  const inRole = (role: string, addresses: readonly EmailTransportAddress[]) =>
    uniqueAddresses(addresses).map((entry) => ({
      role,
      address: entry.address,
      displayName: entry.name ?? null,
    }))
  return [
    ...inRole("from", [message.from]),
    ...inRole("to", message.to),
    ...inRole("cc", message.cc),
    ...inRole("bcc", message.bcc),
    ...inRole("reply_to", message.replyTo ? [message.replyTo] : []),
  ]
}

function domainOf(address: string): string {
  const at = address.lastIndexOf("@")
  const domain = at === -1 ? "" : address.slice(at + 1).trim()
  return domain.length === 0 ? "unsealed.local" : domain
}

/** When a message was on the wire, to tell which one of a thread is the latest. */
function wireTimeOf(message: EmailMessageRecord): number {
  return (
    timeOf(message, "sentAt") ?? timeOf(message, "receivedAt") ?? timeOf(message, "createdAt") ?? 0
  )
}

/**
 * Event/audit payload for a message. Deliberately omits every body and
 * recipient list: spec 14 §17 says message content must not be logged
 * unnecessarily, and an event envelope is a log.
 */
function emailMessageSummary(message: EmailMessageRecord): Record<string, unknown> {
  return {
    id: message.id,
    threadId: message.threadId,
    direction: message.direction,
    status: message.status,
    subject: message.subject,
    messageId: message.messageId,
    providerId: message.providerId,
    providerMessageId: message.providerMessageId,
  }
}

function permissionOf(
  ctx: EmailServiceContext,
  object: "email_thread" | "email_message",
  action: "read" | "create" | "update" | "delete" | "send_external",
) {
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object,
    action,
  }
}

/* ------------------------------ contract ------------------------------ */

export type EmailInboundResult = {
  status: "created" | "duplicate"
  threadId: string
  messageId: string
  /** How the thread was chosen — useful in webhook logs. */
  threadReason: "reference" | "subject" | "new" | "existing"
}

export type EmailDeliveryResult = {
  status: "updated" | "ignored"
  /** Why nothing changed, for the webhook log. */
  detail?: string
}

/* ------------------------------ service ------------------------------- */

/**
 * Email domain service (spec 14-email, P0) — mirrors the `people` reference.
 *
 * Every session method:
 *  1. calls `requirePermission()` FIRST, before any read or write;
 *  2. works through the injected stores (never a repository or SQL);
 *  3. emits the domain event via the `CommunicationEvents` constant;
 *  4. writes an audit row (mutations only).
 *
 * `receiveInboundEmail()` and `recordDelivery()` are the exceptions and take
 * no `ServiceContext` on purpose: their caller is a provider webhook, not a
 * user, so there is no session to gate. Its authentication happened upstream
 * — the integrations framework verified the signature in constant time before
 * dispatching to the provider's `handle()`. Same precedent as
 * `integrations/service.ts#ingestWebhook` and the public form-submission
 * path. Both are idempotent, so a retried delivery changes nothing.
 *
 * SECRETS: the service never reads a credential store. It asks
 * `deps.secrets.readApiKey()` for one value, hands it straight to the
 * transport, and pushes every provider error through
 * `redactIntegrationSecrets()` before it reaches `last_error`, an audit row
 * or an exception message.
 */
export function createEmailService(deps: EmailServiceDeps) {
  const events = deps.events ?? getEventBus()
  const now = deps.now ?? (() => new Date())
  const windowDays = deps.subjectFallbackWindowDays ?? 30

  /** Cutoff for the subject fallback; null when the window is disabled. */
  function activeSince(): Date | null {
    if (windowDays <= 0) return null
    return new Date(now().getTime() - windowDays * 24 * 60 * 60 * 1000)
  }

  function mintMessageId(workspaceId: string, fromAddress: string): string {
    const raw =
      deps.newMessageId?.({ workspaceId, fromAddress }) ??
      `${randomUUID()}@${domainOf(fromAddress)}`
    return normalizeEmailMessageId(raw) ?? `${randomUUID()}@unsealed.local`
  }

  /**
   * Where the resolver looks. An answer can name an email of a conversation
   * that was deleted. Nobody would see the answer there, so those do not count.
   */
  const conversations: EmailThreadLookupPort = {
    findThreadByMatch: (workspaceId, match) => deps.threads.findThreadByMatch(workspaceId, match),
    async findThreadIdsByMessageIds(workspaceId, messageIds) {
      const matches = await deps.threads.findThreadIdsByMessageIds(workspaceId, messageIds)
      const threadIds = [...new Set(matches.map((match) => match.threadId))]
      const threads = await Promise.all(
        threadIds.map((id) => deps.threads.findById(workspaceId, id)),
      )
      const visible = new Set(threads.map((thread) => thread?.id))
      return matches.filter((match) => visible.has(match.threadId))
    },
  }

  /**
   * Place a message in a thread, creating one when nothing matches. Returns
   * the thread id and how it was chosen. The keys frozen onto a new thread
   * come from the resolver — see `threading.ts`.
   */
  async function placeInThread(
    workspaceId: string,
    input: {
      subject: string | null
      inReplyTo: string | null
      referenceIds: string[]
      addresses: (string | null)[]
      links: { personId?: string | null; companyId?: string | null; dealId?: string | null }
      ownerId?: string | null
      actorId?: string
      occurredAt: Date
    },
  ): Promise<{ threadId: string; reason: "reference" | "subject" | "new" }> {
    const resolution = await resolveEmailThread(conversations, {
      workspaceId,
      subject: input.subject,
      inReplyTo: input.inReplyTo,
      references: input.referenceIds,
      addresses: input.addresses,
      activeSince: activeSince(),
    })
    if (resolution.threadId !== null) {
      return { threadId: resolution.threadId, reason: resolution.reason }
    }
    const thread = await deps.threads.create(
      workspaceId,
      {
        subject: input.subject,
        normalizedSubject: resolution.normalizedSubject,
        participantKey: resolution.participantKey,
        status: "open",
        lastMessageAt: input.occurredAt,
        ownerId: input.ownerId ?? null,
        personId: input.links.personId ?? null,
        companyId: input.links.companyId ?? null,
        dealId: input.links.dealId ?? null,
      },
      input.actorId,
    )
    return { threadId: thread.id, reason: "new" }
  }

  /** Store a message in the thread it was placed in. */
  async function createMessageIn(
    workspaceId: string,
    placed: { threadId: string; reason?: string },
    values: Record<string, unknown>,
    actorId?: string,
  ): Promise<EmailMessageDetail> {
    try {
      return await deps.messages.create(
        workspaceId,
        { ...values, threadId: placed.threadId },
        actorId,
      )
    } catch (error) {
      // Do not leave an empty conversation behind.
      if (placed.reason === "new") {
        await deps.threads.softDelete(workspaceId, placed.threadId, actorId).catch(() => undefined)
      }
      throw error
    }
  }

  /** Who an email comes from, and that this account may say so. */
  function senderOf(
    connection: EmailOutboundConnectionRecord,
    requested: EmailAddressInput | null | undefined,
  ): EmailTransportAddress {
    const configured = normalizeEmailAddress(readStringField(connection.config, "fromAddress"))
    const address = requested?.address ?? configured
    if (!address) throw new EmailSenderAddressMissingError()
    if (configured && domainOf(address) !== domainOf(configured)) {
      throw new EmailSenderNotAllowedError(domainOf(configured))
    }
    return { address, name: requested?.name ?? readStringField(connection.config, "fromName") }
  }

  /**
   * The message an email answers. It comes from our own store and never from
   * the client: a caller cannot splice an email into a thread it cannot see.
   * With only a thread it is the latest one in it, so that a follow-up lands
   * in the same conversation at the other side too.
   */
  async function parentOf(
    workspaceId: string,
    input: SendEmailMessageInput,
  ): Promise<EmailMessageRecord | null> {
    if (input.replyToMessageId) {
      const parent = await deps.messages.findById(workspaceId, input.replyToMessageId)
      if (!parent) throw new EmailMessageNotFoundError(input.replyToMessageId)
      return parent
    }
    if (!input.threadId) return null
    const found = await deps.threads.findWithMessages(workspaceId, input.threadId)
    const arrived = (found?.messages ?? [])
      .map((entry) => entry.message)
      .filter(
        (message) =>
          ["sent", "delivered", "received"].includes(String(message.status)) &&
          readStringField(message, "messageId") !== null,
      )
      .sort((a, b) => wireTimeOf(a) - wireTimeOf(b))
    return arrived.at(-1) ?? null
  }

  /**
   * The files to send along, as the sender may open them: what goes out, and
   * what is written down about it. All sizes first, so that no huge file is
   * read into memory only to be refused.
   */
  async function loadAttachments(
    ctx: EmailServiceContext,
    wanted: SendEmailMessageInput["attachments"],
  ) {
    const stored: StoredEmailAttachment[] = []
    const wire: EmailTransportAttachment[] = []
    const drafts: string[] = []
    if (wanted.length === 0) return { stored, wire, drafts }
    const { files } = deps
    if (!files) throw new EmailAttachmentsUnavailableError()

    let total = 0
    for (const { fileId, contentId, isInline } of wanted) {
      const { fileName, mimeType, sizeBytes, draft } = await files.getForEmail(ctx, fileId)
      total += sizeBytes
      if (draft) drafts.push(fileId)
      stored.push({ fileId, fileName, mimeType, sizeBytes, contentId: contentId ?? null, isInline })
    }
    if (total > MAX_EMAIL_ATTACHMENT_BYTES) throw new EmailAttachmentsTooLargeError(total)

    for (const { fileId, fileName, mimeType, contentId, isInline } of stored) {
      const { content } = await files.read(ctx, fileId)
      wire.push({
        fileName,
        contentType: mimeType ?? "application/octet-stream",
        content,
        contentId: isInline ? contentId : null,
      })
    }
    return { stored, wire, drafts }
  }

  /* ------------------------------ reads ------------------------------ */

  async function listThreads(
    ctx: EmailServiceContext,
    rawQuery: unknown,
  ): Promise<EmailThreadListResult> {
    requirePermission(permissionOf(ctx, "email_thread", "read"))
    const query = emailThreadQuerySchema.parse(rawQuery)
    return deps.threads.list(ctx.workspaceId, query)
  }

  async function getThread(ctx: EmailServiceContext, id: string): Promise<EmailThreadDetail> {
    requirePermission(permissionOf(ctx, "email_thread", "read"))
    const found = await deps.threads.findWithMessages(ctx.workspaceId, id)
    if (!found) throw new EmailThreadNotFoundError(id)
    return found
  }

  async function getMessage(ctx: EmailServiceContext, id: string): Promise<EmailMessageDetail> {
    requirePermission(permissionOf(ctx, "email_message", "read"))
    const found = await deps.messages.findWithDetail(ctx.workspaceId, id)
    if (!found) throw new EmailMessageNotFoundError(id)
    return found
  }

  /* ------------------------------ writes ----------------------------- */

  /**
   * Link a thread to CRM records, rename it or archive it. `personId`,
   * `companyId` and `dealId` are plain uuids — this module does not own
   * those tables and never joins across them.
   */
  async function updateThread(
    ctx: EmailServiceContext,
    id: string,
    rawPatch: unknown,
  ): Promise<EmailThreadRecord> {
    requirePermission(permissionOf(ctx, "email_thread", "update"))
    const patch = updateEmailThreadSchema.parse(rawPatch)
    const before = await deps.threads.findById(ctx.workspaceId, id)
    if (!before) throw new EmailThreadNotFoundError(id)
    const after = await deps.threads.update(ctx.workspaceId, id, { ...patch }, ctx.actorId)
    if (!after) throw new EmailThreadNotFoundError(id)
    if (isNewThreadLink(before, after)) {
      await events.emit(
        createEvent({
          event: CommunicationEvents.EmailThreadLinked,
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          entityType: "email_thread",
          entityId: id,
          before,
          after,
          correlationId: ctx.correlationId,
        }),
      )
    }
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "update",
      object: "email_thread",
      recordId: id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  /**
   * Compose, persist, send, record the outcome.
   *
   * The row is written BEFORE the provider call (status `queued`) so a send
   * that fails half-way is visible and retryable instead of vanishing — the
   * same "create first, then handshake" shape `integrations.connect()` uses.
   *
   * With `options.idempotencyKey` a repeated call finds that row and never
   * sends the same email twice; `outgoing.ts` has the rules.
   */
  async function sendMessage(
    ctx: EmailServiceContext,
    rawInput: unknown,
    options: EmailSendOptions = {},
  ): Promise<EmailMessageDetail> {
    // `send_external` (spec 05): viewers may read a thread but may never put
    // a message on the wire in the workspace's name.
    requirePermission(permissionOf(ctx, "email_message", "send_external"))
    const input = sendEmailMessageSchema.parse(rawInput)
    const workspaceId = ctx.workspaceId

    const { idempotencyKey } = options
    const keyedMessageId = idempotencyKey
      ? emailMessageIdForKey({ workspaceId, idempotencyKey, domain: deps.messageIdDomain })
      : null
    const previous = keyedMessageId
      ? await deps.messages.findByMessageId(workspaceId, keyedMessageId)
      : null
    if (previous && isEmailSettled(previous)) return getStored(workspaceId, previous.id)

    // Only the provider that may have the email can say whether it does.
    const undecided = previous !== null && isEmailUndecided(previous)
    const connectionId = undecided
      ? readStringField(previous, "connectionId")
      : (input.connectionId ?? null)
    const connection = await deps.connections.findSendable(workspaceId, connectionId)
    if (!connection) throw new EmailConnectionUnavailableError(connectionId)
    const transport = deps.transports.get(connection.providerId)
    if (!transport) throw new EmailTransportUnavailableError()
    if (undecided) await assertRepeatable(ctx, previous, transport)

    const from = senderOf(connection, input.from)
    const configuredReplyTo = normalizeEmailAddress(
      readStringField(connection.config, "replyToAddress"),
    )
    const people = {
      from,
      to: uniqueAddresses(input.to).map(toTransportAddress),
      cc: uniqueAddresses(input.cc).map(toTransportAddress),
      bcc: uniqueAddresses(input.bcc).map(toTransportAddress),
      replyTo: input.replyTo
        ? toTransportAddress(input.replyTo)
        : configuredReplyTo
          ? { address: configuredReplyTo, name: from.name }
          : null,
    }
    const headers = emailExtraHeaders(options)
    const attachments = await loadAttachments(ctx, input.attachments)

    // A second try repeats the headers of the first one: the thread may have
    // moved on since, and the provider must see the same email.
    const parent = previous ? null : await parentOf(workspaceId, input)
    const inReplyTo = previous
      ? readStringField(previous, "inReplyTo")
      : normalizeEmailMessageId(parent ? readStringField(parent, "messageId") : null)
    const referenceIds = previous
      ? readStringArrayField(previous, "referenceIds")
      : parent
        ? emailReplyReferences({
            messageId: inReplyTo,
            inReplyTo: readStringField(parent, "inReplyTo"),
            referenceIds: readStringArrayField(parent, "referenceIds"),
          })
        : []

    const occurredAt = now()
    const bodyText = emailDisplayText(input.bodyText, input.bodyHtml, { linkTargets: true })
    const bodyHtml = sanitizeEmailHtml(input.bodyHtml, { remoteImages: "keep" })
    const content = {
      status: "queued",
      inReplyTo,
      referenceIds,
      subject: input.subject,
      fromAddress: from.address,
      fromName: from.name ?? null,
      bodyText,
      bodyHtml,
      snippet: emailSnippetOf(bodyText),
      connectionId: connection.id,
      providerId: connection.providerId,
    }

    let detail: EmailMessageDetail
    /** Drafts that became files because this call stored the email. */
    let newFiles: string[] = []
    if (previous) {
      // Two calls can find the same failed email. Whoever gets it back into
      // the queue sends it. An undecided one is safe: the provider knows it.
      const claimed = await deps.messages.update(
        workspaceId,
        previous.id,
        content,
        ctx.actorId,
        undecided ? undefined : ["failed"],
      )
      if (!claimed) throw alreadySending()
      detail = await getStored(workspaceId, previous.id)
    } else {
      const placed = input.threadId
        ? { threadId: await requireThread(workspaceId, input.threadId) }
        : await placeInThread(workspaceId, {
            subject: input.subject,
            inReplyTo,
            referenceIds,
            addresses: [from, ...people.to, ...people.cc, ...people.bcc].map((p) => p.address),
            links: input,
            ownerId: ctx.actorId,
            actorId: ctx.actorId,
            occurredAt,
          })
      const messageId = keyedMessageId ?? mintMessageId(workspaceId, from.address)
      try {
        detail = await createMessageIn(
          workspaceId,
          placed,
          {
            ...content,
            direction: "outbound",
            messageId,
            personId: input.personId ?? null,
            companyId: input.companyId ?? null,
            dealId: input.dealId ?? null,
            participants: participantsOf(people),
            attachments: attachments.stored,
          },
          ctx.actorId,
        )
        newFiles = attachments.drafts
      } catch (error) {
        // Two calls for the same email at the same moment: the other was first.
        const other = keyedMessageId
          ? await deps.messages.findByMessageId(workspaceId, keyedMessageId)
          : null
        if (other) throw alreadySending(error)
        throw error
      }
    }
    const messageId = readStringField(detail.message, "messageId") ?? ""

    // One hop: decrypt, hand to the adapter, forget. Never persisted, never
    // logged, never echoed back through an error message.
    const secret = await deps.secrets.readApiKey(workspaceId, connection.id)
    let sent: EmailTransportSendResult | null = null
    let failure: unknown = null
    try {
      sent = await transport.sendEmail(
        {
          messageId,
          inReplyTo,
          referenceIds,
          subject: input.subject,
          ...people,
          bodyText,
          bodyHtml,
          headers,
          attachments: attachments.wire,
          emailMessageId: detail.message.id,
          idempotencyKey: emailProviderKey(detail.message),
        },
        { workspaceId, connectionId: connection.id, config: connection.config, secret },
      )
    } catch (error) {
      failure = error
    }

    // A webhook can be faster than the answer to our own request. What it
    // reported is newer, so it stays. That another call for the same email
    // could not tell what became of it is no report: this answer settles it.
    const current = await deps.messages.findById(workspaceId, detail.message.id)
    const reported = current !== null && current.status !== "queued" && !isEmailUndecided(current)
    if (sent === null && !reported) {
      const refusal = await recordSendFailure(ctx, detail.message, failure, {
        secret,
        repeatable: idempotencyKey !== undefined,
      })
      // The conversation shows the email that failed, and its files with it.
      if (newFiles.length > 0) await deps.files?.draftsSent(ctx, newFiles)
      throw refusal
    }

    const rejected = sent?.rejected ?? []
    const after = await deps.messages.update(
      workspaceId,
      detail.message.id,
      {
        sentAt: sent?.sentAt ?? occurredAt,
        ...(sent?.providerMessageId ? { providerMessageId: sent.providerMessageId } : {}),
        ...(reported
          ? {}
          : {
              status: sent?.status ?? "sent",
              lastError:
                rejected.length > 0
                  ? `Everybody got this email except ${rejected.join(", ")}: the mail server refused the address.`
                  : null,
              lastErrorAt: rejected.length > 0 ? occurredAt : null,
            }),
      },
      ctx.actorId,
    )
    await deps.threads.refreshCounters(workspaceId, detail.message.threadId, occurredAt)
    if (newFiles.length > 0) await deps.files?.draftsSent(ctx, newFiles)

    const stored = after ?? detail.message
    await events.emit(
      createEvent({
        event: CommunicationEvents.EmailSent,
        workspaceId,
        actorId: ctx.actorId,
        entityType: "email_message",
        entityId: stored.id,
        after: emailMessageSummary(stored),
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId,
      actorId: ctx.actorId,
      action: "send",
      object: "email_message",
      recordId: stored.id,
      after: emailMessageSummary(stored),
      correlationId: ctx.correlationId,
    })
    return { ...detail, message: stored }
  }

  async function getStored(workspaceId: string, id: string): Promise<EmailMessageDetail> {
    const found = await deps.messages.findWithDetail(workspaceId, id)
    if (!found) throw new EmailMessageNotFoundError(id)
    return found
  }

  async function requireThread(workspaceId: string, id: string): Promise<string> {
    const thread = await deps.threads.findById(workspaceId, id)
    if (!thread) throw new EmailThreadNotFoundError(id)
    return thread.id
  }

  function alreadySending(cause?: unknown): EmailSendFailedError {
    return new EmailSendFailedError("This email is being sent at this moment.", {
      retryable: true,
      retryAfterSeconds: 60,
      cause,
    })
  }

  /** Throws when sending this email again could deliver it twice. */
  async function assertRepeatable(
    ctx: EmailServiceContext,
    message: EmailMessageRecord,
    transport: EmailTransportPort,
  ): Promise<void> {
    const decision = emailRepeatDecision(message, {
      now: now(),
      idempotentSends: transport.idempotentSends === true,
    })
    if (decision === "repeat") return
    if (decision === "busy") throw alreadySending()
    throw await recordSendFailure(
      ctx,
      message,
      new EmailTransportError(EMAIL_OUTCOME_UNKNOWN, { maybeSent: true }),
      { secret: null, repeatable: false },
    )
  }

  /** Write down why an email did not go out, and return the error to throw. */
  async function recordSendFailure(
    ctx: EmailServiceContext,
    message: EmailMessageRecord,
    error: unknown,
    options: { secret: string | null; repeatable: boolean },
  ): Promise<EmailSendFailedError> {
    const known = error instanceof EmailTransportError ? error : null
    const maybeSent = known?.maybeSent ?? false
    const reason = maybeSent
      ? EMAIL_OUTCOME_UNKNOWN
      : redactIntegrationSecrets(
          error instanceof Error ? error.message : String(error),
          options.secret,
        )
    const failed = await deps.messages.update(
      ctx.workspaceId,
      message.id,
      {
        status: "failed",
        lastError: reason,
        // Left alone when the outcome is unknown. See `emailProviderKey`.
        ...(maybeSent ? {} : { lastErrorAt: now() }),
      },
      ctx.actorId,
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "send_failed",
      object: "email_message",
      recordId: message.id,
      after: { ...emailMessageSummary(failed ?? message), lastError: reason },
      correlationId: ctx.correlationId,
    })
    return new EmailSendFailedError(reason, {
      retryable: (known?.retryable ?? false) && (options.repeatable || !maybeSent),
      retryAfterSeconds: known?.retryAfterSeconds,
      maybeSent,
      cause: error,
    })
  }

  /**
   * Store a verified inbound message. Called from a provider's webhook
   * `handle()` — no session (see the service header).
   *
   * IDEMPOTENT: the framework may re-dispatch a delivery that previously
   * failed, so the first thing this does is look the normalised Message-ID
   * up. A hit returns the existing row and emits nothing.
   */
  async function receiveInboundEmail(rawInput: unknown): Promise<EmailInboundResult> {
    const input = inboundEmailMessageSchema.parse(toStorable(rawInput))
    const workspaceId = input.workspaceId
    const messageId = normalizeEmailMessageId(input.messageId)

    if (messageId !== null) {
      const existing = await deps.messages.findByMessageId(workspaceId, messageId)
      if (existing) {
        return {
          status: "duplicate",
          threadId: existing.threadId,
          messageId: existing.id,
          threadReason: "existing",
        }
      }
    }

    const occurredAt = input.receivedAt ?? now()
    const inReplyTo = normalizeEmailMessageId(input.inReplyTo)
    const referenceIds = parseEmailReferenceChain(input.references)
    const people = [input.from, ...input.to, ...input.cc, ...input.bcc]
    const placed = await placeInThread(workspaceId, {
      subject: input.subject ?? null,
      inReplyTo,
      referenceIds,
      addresses: people.map((entry) => entry.address),
      links: {},
      occurredAt,
    })

    // Provider HTML is scrubbed before it is stored, and the text we serve
    // is derived from the text part when there is one (see sanitize.ts).
    const bodyText = emailDisplayText(input.bodyText, input.bodyHtml)
    const bodyHtml = sanitizeEmailHtml(input.bodyHtml)
    const detail = await createMessageIn(workspaceId, placed, {
      direction: "inbound",
      status: "received",
      messageId,
      inReplyTo,
      referenceIds,
      subject: input.subject ?? null,
      fromAddress: input.from.address,
      fromName: input.from.name ?? null,
      bodyText,
      bodyHtml,
      snippet: emailSnippetOf(bodyText),
      connectionId: input.connectionId ?? null,
      providerId: input.providerId ?? null,
      providerMessageId: input.providerMessageId ?? null,
      receivedAt: occurredAt,
      participants: participantsOf(input),
      attachments: input.attachments,
    })
    await deps.threads.refreshCounters(workspaceId, placed.threadId, occurredAt)

    await events.emit(
      createEvent({
        event: CommunicationEvents.EmailReceived,
        workspaceId,
        actorType: "integration",
        entityType: "email_message",
        entityId: detail.message.id,
        // Who wrote is the one thing listeners need to find the person.
        after: { ...emailMessageSummary(detail.message), fromAddress: input.from.address },
        correlationId: input.correlationId ?? undefined,
      }),
    )
    await deps.audit({
      workspaceId,
      actorId: null,
      action: "receive",
      object: "email_message",
      recordId: detail.message.id,
      after: emailMessageSummary(detail.message),
      correlationId: input.correlationId ?? null,
      source: "integration",
    })

    return {
      status: "created",
      threadId: placed.threadId,
      messageId: detail.message.id,
      threadReason: placed.reason,
    }
  }

  /**
   * Keep the files of an email that is stored already: no file is worth
   * losing the email for. Called from a provider's webhook `handle()` — no
   * session (see the service header).
   *
   * `missing` counts those that may work another time. The ones we do not
   * keep stay known by name, and so does everything without file storage.
   */
  async function receiveFiles(input: InboundEmailFiles): Promise<{
    missing: number
    cause?: unknown
  }> {
    const { workspaceId, messageId } = input
    const detail = await deps.messages.findWithDetail(workspaceId, messageId)
    if (!deps.files || detail?.message.direction !== "inbound") return { missing: 0 }
    const waiting = detail.attachments.filter((attachment) => !attachment.fileId)
    let missing = 0
    let cause: unknown
    for (const file of input.files) {
      const known = inboundEmailAttachmentSchema.parse(
        toStorable({ fileName: file.fileName, contentId: file.contentId }),
      )
      const at = waiting.findIndex(
        (attachment) =>
          attachment.fileName === known.fileName &&
          (attachment.contentId ?? null) === (known.contentId ?? null),
      )
      const [attachment] = at < 0 ? [] : waiting.splice(at, 1)
      if (!attachment) continue
      try {
        const { fileName, mimeType, load } = file
        await deps.files.storeReceived(workspaceId, {
          fileName,
          mimeType,
          load,
          // The provider may deliver again while we are still busy with the first delivery.
          attach: ({ id: fileId, mimeType, sizeBytes }) =>
            deps.messages.attachFile(workspaceId, attachment.id, { fileId, mimeType, sizeBytes }),
        })
      } catch (error) {
        missing += 1
        cause ??= error
      }
    }
    return { missing, cause }
  }

  /**
   * What became of an email after the provider took it. Called from a
   * provider's webhook `handle()` — no session (see the service header).
   *
   * Webhooks arrive late, twice and in any order, so a status only moves
   * forward: sent, delivered, bounced.
   */
  async function recordDelivery(rawInput: unknown): Promise<EmailDeliveryResult> {
    const input = emailDeliveryUpdateSchema.parse(rawInput)
    const { workspaceId } = input
    const detail = await deps.messages.findWithDetail(workspaceId, input.emailMessageId)
    const message = detail?.message
    if (
      !message ||
      message.direction !== "outbound" ||
      message.connectionId !== input.connectionId
    ) {
      return { status: "ignored", detail: "no such email" }
    }
    const knownAs = readStringField(message, "providerMessageId")
    if (knownAs && input.providerMessageId && knownAs !== input.providerMessageId) {
      return { status: "ignored", detail: "an earlier try of this email" }
    }

    const reason = input.reason ?? null
    const complained = input.status === "complained"
    // Spam or not, it arrived.
    const status = input.status === "complained" ? "delivered" : input.status
    const replaces: Record<typeof status, readonly string[]> = {
      // Also an email we had given up on without knowing what became of it.
      delivered: ["queued", "sent", "failed"],
      failed: ["queued", "sent"],
      bounced: ["queued", "sent", "failed", "delivered"],
    }
    const moves = replaces[status].includes(String(message.status))
    if (!moves && !(complained && message.lastError !== reason)) {
      return { status: "ignored", detail: "already known" }
    }

    const occurredAt = now()
    const after = await deps.messages.update(
      workspaceId,
      message.id,
      {
        ...(moves ? { status } : {}),
        providerMessageId: knownAs ?? input.providerMessageId ?? null,
        sentAt: message.sentAt ?? occurredAt,
        lastError: reason,
        lastErrorAt: reason === null ? null : occurredAt,
      },
      undefined,
      moves ? replaces[status] : [String(message.status)],
    )
    // Other news arrived at the same moment. Decide again with what it left.
    if (!after) return recordDelivery(rawInput)
    if (input.status === "delivered") return { status: "updated" }

    const recipients = (detail?.participants ?? []).filter((entry) =>
      ["to", "cc", "bcc"].includes(entry.role),
    )
    const summary = {
      ...emailMessageSummary(after),
      // With several recipients the address at fault may be another person's.
      personId: recipients.length === 1 ? readStringField(after, "personId") : null,
    }
    // Listeners stop writing to the person, which a full mailbox does not
    // deserve: it may work again tomorrow.
    const event = complained
      ? EmailEvents.Complained
      : input.status === "bounced" && input.permanent
        ? CommunicationEvents.EmailBounced
        : null
    if (event !== null) {
      await events.emit(
        createEvent({
          event,
          workspaceId,
          actorType: "integration",
          entityType: "email_message",
          entityId: message.id,
          after: summary,
        }),
      )
    }
    await deps.audit({
      workspaceId,
      actorId: null,
      action: input.status,
      object: "email_message",
      recordId: message.id,
      after: { ...summary, lastError: reason },
      source: "integration",
    })
    return { status: "updated" }
  }

  async function deleteThread(ctx: EmailServiceContext, id: string): Promise<EmailThreadRecord> {
    requirePermission(permissionOf(ctx, "email_thread", "delete"))
    const before = await deps.threads.findById(ctx.workspaceId, id)
    if (!before) throw new EmailThreadNotFoundError(id)
    await deps.threads.softDelete(ctx.workspaceId, id, ctx.actorId)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "delete",
      object: "email_thread",
      recordId: id,
      before,
      correlationId: ctx.correlationId,
    })
    return before
  }

  return {
    listThreads,
    getThread,
    getMessage,
    updateThread,
    sendMessage,
    receiveInboundEmail,
    receiveFiles,
    recordDelivery,
    deleteThread,
  }
}

export type EmailService = ReturnType<typeof createEmailService>
