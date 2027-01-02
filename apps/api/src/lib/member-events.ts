import type { JoinedMember } from "@unsealed-crm/auth"
import { createDomainEventEmitter } from "@unsealed-crm/crm/src/domain-events"
import { getDb } from "@unsealed-crm/database"
import { createWorkspaceSettingsRepository } from "@unsealed-crm/database/src/repositories/settings-repository"
import { SecurityEvents } from "@unsealed-crm/events"

/**
 * Somebody accepted an invitation. Joining is part of signing in, so it does
 * not go through the settings service, but automations and webhooks are told
 * with the same event and the same record as when an admin lets somebody back
 * in. The one who did it is the new member.
 */
export async function announceJoined(joined: JoinedMember): Promise<void> {
  const { workspaceId, membershipId, userId, correlationId } = joined
  const member = await createWorkspaceSettingsRepository().findMember(
    getDb(),
    workspaceId,
    membershipId,
  )
  if (!member) return
  await createDomainEventEmitter()(
    { workspaceId, actorId: userId, correlationId },
    {
      event: SecurityEvents.MemberActivated,
      entityType: "membership",
      entityId: membershipId,
      after: member,
    },
  )
}
