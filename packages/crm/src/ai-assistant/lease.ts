/**
 * Leases for AI work that outlives a request: agent runs and analyses.
 *
 * A row in `running` is only believable while somebody keeps saying so. The
 * process that works on it holds `lease_expires_at` a little in the future
 * and pushes it forward while it works. A process that dies stops pushing, so
 * a `running` row whose lease has passed is known to be abandoned.
 *
 * Abandoned work is closed, never started again: its provider calls were paid
 * for, and an agent's proposals may already be waiting for approval.
 */

/**
 * The state a stored row must be in for a change to apply. Starting, renewing,
 * finishing and recovering work are all one conditional UPDATE:
 *  - `queued`: nobody has started it;
 *  - `running`: somebody works on it (the caller, in practice);
 *  - `abandoned`: running, but its lease passed, so that process is gone.
 */
export type AiWorkGuard = "queued" | "running" | "abandoned"

/** How long a silent process is still believed to be alive. */
export const AI_LEASE_SECONDS = 120

/** Four chances to renew before the lease passes. */
const RENEW_EVERY_MS = 30_000

/**
 * Queued work older than this is not started any more. An agent that answers
 * yesterday's event helps nobody, and a queue that was down for days must not
 * spend a month's allowance the moment it comes back.
 */
export const AI_QUEUE_MAX_AGE_MS = 24 * 60 * 60 * 1000

/**
 * Do `work` while renewing the lease behind it. `renew` answers false when the
 * row is no longer ours (somebody closed it); `work` then sees its signal
 * abort and must stop without writing. A failed renewal is not that: the next
 * one may work, and the writes of `work` are guarded by the row's status.
 */
export async function withAiLease<T>(
  renew: () => Promise<boolean>,
  work: (signal: AbortSignal) => Promise<T>,
  renewEveryMs: number = RENEW_EVERY_MS,
): Promise<T> {
  const lost = new AbortController()
  const timer = setInterval(() => {
    renew().then(
      (held) => {
        if (!held) lost.abort()
      },
      () => undefined,
    )
  }, renewEveryMs)
  try {
    return await work(lost.signal)
  } finally {
    clearInterval(timer)
  }
}

/** Is queued work too old to start? */
export function isStaleAiWork(createdAt: unknown, now: Date): boolean {
  const created = createdAt instanceof Date ? createdAt : new Date(String(createdAt))
  return now.getTime() - created.getTime() > AI_QUEUE_MAX_AGE_MS
}
