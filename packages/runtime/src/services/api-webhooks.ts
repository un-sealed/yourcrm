import {
  createApiWebhooksService,
  createFetchWebhookTransport,
  createNodeDnsResolver,
  type ApiWebhooksService,
  type WebhookDnsResolverPort,
  type WebhookTransportPort,
} from "@unsealed-crm/crm/src/api-webhooks"
import { getDb, writeAudit } from "@unsealed-crm/database"
import { findActiveMemberRoles } from "@unsealed-crm/database/src/repositories/active-member"
import { createApiWebhooksRepository } from "@unsealed-crm/database/src/repositories/api-webhooks-repository"
import { getEventBus } from "@unsealed-crm/events"
import { webhookDeliverJob } from "@unsealed-crm/workflows"
import { enqueueJob } from "../queues"
import { lazyService } from "./lazy"

/**
 * Only for tests. The address guard refuses every local target, rightly, so a
 * test that wants to receive a delivery replaces the way out of the building
 * and not the guard.
 */
export type ApiWebhooksServiceOptions = {
  transport?: WebhookTransportPort
  resolveDns?: WebhookDnsResolverPort
}

export function createDefaultApiWebhooksService(
  options: ApiWebhooksServiceOptions = {},
): ApiWebhooksService {
  const db = getDb()
  const repository = createApiWebhooksRepository()
  return createApiWebhooksService({
    store: {
      list: (workspaceId, query) => repository.listSubscriptions(db, { workspaceId, ...query }),
      findById: (workspaceId, id) => repository.findSubscriptionById(db, workspaceId, id),
      findActiveForEvent: (workspaceId, eventName) =>
        repository.findActiveSubscriptionsForEvent(db, workspaceId, eventName),
      create: (workspaceId, input, actorId) =>
        repository.createSubscription(db, workspaceId, input, actorId),
      update: (workspaceId, id, patch, actorId) =>
        repository.updateSubscription(db, workspaceId, id, patch, actorId),
      rotateSecret: (workspaceId, id, secret, actorId) =>
        repository.rotateSubscriptionSecret(db, workspaceId, id, secret, actorId),
      readSecret: (workspaceId, subscriptionId) =>
        repository.readSubscriptionSecret(db, workspaceId, subscriptionId),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDeleteSubscription(db, workspaceId, id, actorId)
      },
      recordOutcome: (workspaceId, subscriptionId, outcome) =>
        repository.recordSubscriptionOutcome(db, workspaceId, subscriptionId, outcome),
    },
    deliveries: {
      list: (workspaceId, query) => repository.listDeliveries(db, { workspaceId, ...query }),
      findById: (workspaceId, id) => repository.findDeliveryById(db, workspaceId, id),
      findForDelivery: (workspaceId, id) => repository.findDeliveryForWorker(db, workspaceId, id),
      createIfAbsent: (workspaceId, input) =>
        repository.createDeliveryIfAbsent(db, workspaceId, input),
      claim: (workspaceId, id, attempt, at) =>
        repository.claimDelivery(db, workspaceId, id, attempt, at),
      recordAttempt: (workspaceId, id, input) =>
        repository.recordDeliveryAttempt(db, workspaceId, id, input),
    },
    apiKeys: {
      list: (workspaceId, query) => repository.listApiKeys(db, { workspaceId, ...query }),
      findById: (workspaceId, id) => repository.findApiKeyById(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.createApiKey(db, workspaceId, input, actorId),
      findByRawKey: (rawKey, at) => repository.findApiKeyByRawKey(db, rawKey, at),
      touchLastUsed: (workspaceId, id, at) =>
        repository.touchApiKeyLastUsed(db, workspaceId, id, at),
      revoke: (workspaceId, id, actorId) => repository.revokeApiKey(db, workspaceId, id, actorId),
      creatorRoles: (workspaceId, userIds) => findActiveMemberRoles(db, workspaceId, userIds),
    },
    queue: {
      enqueueWebhookDelivery: async ({ runAt, ...request }) => {
        await enqueueJob(webhookDeliverJob, request, runAt === undefined ? {} : { runAt })
      },
    },
    transport: options.transport ?? createFetchWebhookTransport(),
    resolveDns: options.resolveDns ?? createNodeDnsResolver(),
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? "user" })
    },
    events: getEventBus(),
  })
}

/** The API manages subscriptions and keys, the worker sends the deliveries. */
export const getApiWebhooksService = lazyService(() => createDefaultApiWebhooksService())
