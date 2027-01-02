import { loadEnv } from "@unsealed-crm/config"
import {
  createConsoleEmailProvider,
  createEmailProviders,
  createEmailService,
  type EmailAuditInput,
  type EmailProviderHandlers,
  type EmailService,
  type EmailTransportPort,
} from "@unsealed-crm/crm/src/email"
import { pickIntegrationConnection } from "@unsealed-crm/crm/src/integrations"
import { getDb, writeAudit } from "@unsealed-crm/database"
import {
  createEmailRepository,
  type CreateEmailMessageInput,
  type CreateEmailThreadInput,
  type UpdateEmailMessageInput,
  type UpdateEmailThreadInput,
} from "@unsealed-crm/database/src/repositories/email-repository"
import { createIntegrationsRepository } from "@unsealed-crm/database/src/repositories/integrations-repository"
import { getEventBus } from "@unsealed-crm/events"
import {
  defineIntegrationProvider,
  getIntegrationProviderRegistry,
  type IntegrationProvider,
} from "@unsealed-crm/integrations"
import { getFilesService } from "./files"
import { lazyService } from "./lazy"

/** A registered provider that can also put mail on the wire. */
function emailTransportOf(provider: IntegrationProvider | null): EmailTransportPort | null {
  return provider && "sendEmail" in provider
    ? (provider as IntegrationProvider & EmailTransportPort)
    : null
}

export type DefaultEmailServiceOptions = {
  /** Who the audit log names when a call does not say so itself. Default: `user`. */
  auditSource?: EmailAuditInput["source"]
}

/**
 * The email service over the real database, the connected providers and the
 * event bus.
 *
 * Everything that sends email for a workspace, in the API and in the worker,
 * takes it from here. A copy of this wiring would sooner or later choose another mailbox,
 * thread differently or miss the delivery news.
 *
 * Nothing is opened before the first call, so a route module may create one
 * without touching the database at import time.
 */
export function createDefaultEmailService(options: DefaultEmailServiceOptions = {}): EmailService {
  const db = getDb()
  const repository = createEmailRepository()
  const integrations = createIntegrationsRepository()
  const registry = getIntegrationProviderRegistry()
  registerEmailProviders()

  return createEmailService({
    // A Message-ID must be unique in the whole world, and the name of this
    // installation is what makes it so.
    messageIdDomain: new URL(loadEnv().APP_URL).hostname,
    files: getFilesService(),
    threads: {
      list: (workspaceId, query) =>
        repository.searchThreads(db, {
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          query: query.query,
          status: query.status,
          personId: query.personId,
          companyId: query.companyId,
          dealId: query.dealId,
        }),
      findById: (workspaceId, id) => repository.findThreadById(db, workspaceId, id),
      findWithMessages: (workspaceId, id) => repository.findThreadWithMessages(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.createThread(
          db,
          workspaceId,
          input as unknown as CreateEmailThreadInput,
          actorId,
        ),
      update: (workspaceId, id, patch, actorId) =>
        repository.updateThread(
          db,
          workspaceId,
          id,
          patch as unknown as UpdateEmailThreadInput,
          actorId,
        ),
      refreshCounters: (workspaceId, threadId, lastMessageAt) =>
        repository.refreshThreadCounters(db, workspaceId, threadId, lastMessageAt),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDelete(db, workspaceId, id, actorId)
      },
      findThreadIdsByMessageIds: (workspaceId, messageIds) =>
        repository.findThreadIdsByMessageIds(db, workspaceId, messageIds),
      findThreadByMatch: (workspaceId, match) =>
        repository.findThreadByMatch(db, workspaceId, match),
    },
    messages: {
      // All or nothing: an email stored without its recipients would look
      // like one that was written to nobody, and a retry would not repair it.
      create: (workspaceId, input, actorId) =>
        db.transaction((tx) =>
          repository.createMessage(
            tx,
            workspaceId,
            input as unknown as CreateEmailMessageInput,
            actorId,
          ),
        ),
      update: (workspaceId, id, patch, actorId, onlyIfStatus) =>
        repository.updateMessage(
          db,
          workspaceId,
          id,
          patch as unknown as UpdateEmailMessageInput,
          actorId,
          onlyIfStatus,
        ),
      findById: (workspaceId, id) => repository.findMessageById(db, workspaceId, id),
      findByMessageId: (workspaceId, messageId) =>
        repository.findMessageByMessageId(db, workspaceId, messageId),
      findWithDetail: (workspaceId, id) => repository.findMessageWithDetail(db, workspaceId, id),
      attachFile: (workspaceId, attachmentId, file) =>
        repository.attachFile(db, workspaceId, attachmentId, file),
    },
    connections: {
      // When nobody names a connection it is the oldest one: connecting a
      // second account must not silently change whom everybody writes as.
      findSendable: async (workspaceId, connectionId) => {
        const senders = new Map(
          registry.byCapability("email.send").map((provider) => [provider.id, provider]),
        )
        const candidates = connectionId
          ? [await integrations.findConnectionById(db, workspaceId, connectionId)]
          : (
              await integrations.listConnections(db, {
                workspaceId,
                status: "connected",
                order: "asc",
                limit: 200,
              })
            ).data
        const used = pickIntegrationConnection(
          candidates.filter((row) => row !== null),
          senders,
        )
        return used ? { id: used.id, providerId: used.providerId, config: used.config } : null
      },
    },
    secrets: {
      // The ONE path from sealed storage to plaintext. The service hands the
      // value straight to the provider adapter and never stores it.
      readApiKey: (workspaceId, connectionId) =>
        integrations.readCredentialSecret(db, workspaceId, connectionId, "api_key"),
    },
    transports: { get: (providerId) => emailTransportOf(registry.get(providerId)) },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? options.auditSource ?? "user" })
    },
    events: getEventBus(),
  })
}

/** For people's own emails and for the webhooks of every email provider. */
export const getEmailService = lazyService(() => createDefaultEmailService())

/**
 * Make email connectable: put its providers into the connector registry,
 * which the integrations catalogue, the webhook endpoint and the service
 * above all read.
 *
 * The API calls it when its routes are loaded, and the service below before it
 * sends anything, so the worker has them too. Building a provider is pure; the
 * service behind its webhook handlers resolves on the first delivery.
 */
export function registerEmailProviders(): void {
  const registry = getIntegrationProviderRegistry()
  const handlers: EmailProviderHandlers = {
    onInboundEmail: (input) => getEmailService().receiveInboundEmail(input),
    onInboundFiles: (input) => getEmailService().receiveFiles(input),
    onDeliveryUpdate: (input) => getEmailService().recordDelivery(input),
  }
  const providers = [
    ...createEmailProviders({ handlers }),
    // Simulated, so the registry leaves it out in production.
    createConsoleEmailProvider({ onInboundEmail: handlers.onInboundEmail }),
  ]
  for (const provider of providers) {
    // Idempotent: a known id means the module graph was evaluated twice (hot
    // reload, a test importing this file alongside another), which is not
    // worth crashing module load over.
    if (!registry.has(provider.id)) registry.register(defineIntegrationProvider(provider))
  }
}
