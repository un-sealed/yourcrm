import { publishToUser, type RealtimeDelivery } from "@unsealed-crm/runtime"
import { disconnectUser, publishToChannel, userChannel } from "./hub"

/** For the API processes only. It is never passed on to a browser. */
const ACCESS_ENDED = "access.ended"

/**
 * End the live connections somebody has in a workspace, whichever API process
 * holds them. Call it after access has ended, not before: whoever still has
 * access connects again at once, and is checked then.
 */
export function endConnections(workspaceId: string, userId: string): Promise<void> {
  return publishToUser(workspaceId, userId, { type: ACCESS_ENDED })
}

/** What any process has to tell a person goes to the connections they have here. */
export function deliver({ workspaceId, userId, message }: RealtimeDelivery): void {
  if (message.type === ACCESS_ENDED) disconnectUser(workspaceId, userId)
  else publishToChannel(userChannel(workspaceId, userId), message)
}
