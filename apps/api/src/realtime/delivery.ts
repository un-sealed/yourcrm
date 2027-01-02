import { disconnectUser } from "./hub"

/**
 * End the live connections somebody has in a workspace. Call it after access has
 * ended, not before: whoever still has access connects again at once, and is
 * checked then. It reaches the connections of this process, like everything in
 * `hub.ts`.
 */
export async function endConnections(workspaceId: string, userId: string): Promise<void> {
  disconnectUser(workspaceId, userId)
}
