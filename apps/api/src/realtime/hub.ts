/**
 * The live connections of this process, grouped by who they belong to.
 *
 * A channel is one person in one workspace. There is deliberately none for a
 * whole workspace: what one member is told is nobody else's business.
 *
 * A subscriber is anything that can send and close, so this file is testable
 * without a server. What other processes have to say arrives through Redis, see
 * `@unsealed-crm/runtime` `realtime.ts` and `delivery.ts`.
 */

export type RealtimeClient = {
  send(data: string): void
  /** End the connection. Whoever still has access opens the next one. */
  close(): void
}

const channels = new Map<string, Set<RealtimeClient>>()

export function userChannel(workspaceId: string, userId: string): string {
  return `user:${workspaceId}:${userId}`
}

/** Join a channel. Returns the unsubscribe function — always call it on socket close. */
export function joinChannel(channel: string, client: RealtimeClient): () => void {
  const subscribers = channels.get(channel) ?? new Set<RealtimeClient>()
  subscribers.add(client)
  channels.set(channel, subscribers)
  return () => {
    subscribers.delete(client)
    if (subscribers.size === 0) channels.delete(channel)
  }
}

/** Best-effort fan-out: a subscriber whose `send` throws (dead socket) is skipped, not fatal. */
export function publishToChannel(channel: string, payload: unknown): void {
  const subscribers = channels.get(channel)
  if (!subscribers || subscribers.size === 0) return
  const message = JSON.stringify(payload)
  for (const client of subscribers) {
    try {
      client.send(message)
    } catch {
      // Cleanup happens via the socket's own close handler, not here.
    }
  }
}

/** End every connection one person has in one workspace, see `delivery.ts`. */
export function disconnectUser(workspaceId: string, userId: string): void {
  for (const client of channels.get(userChannel(workspaceId, userId)) ?? []) client.close()
}

export function channelSize(channel: string): number {
  return channels.get(channel)?.size ?? 0
}

/** Test-only: forget every channel/subscriber (this module holds process-wide singleton state). */
export function resetRealtimeHub(): void {
  channels.clear()
}
