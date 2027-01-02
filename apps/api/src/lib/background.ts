import { captureException } from "@unsealed-crm/observability"

/**
 * Work that an answer does not wait for, such as mailing a reset link: making
 * the visitor wait would show whether the address has an account.
 *
 * It runs in this process and is not repeated. Only use it for what somebody
 * can simply ask for again. `index.ts` waits for it before closing the
 * connections it needs.
 */
const running = new Set<Promise<void>>()

export function inBackground(task: string, work: () => Promise<void>): void {
  const run = Promise.resolve()
    .then(work)
    .catch((err: unknown) => captureException(err, { msg: "background_task_failed", task }))
    .finally(() => running.delete(run))
  running.add(run)
}

export async function finishBackgroundWork(): Promise<void> {
  while (running.size > 0) await Promise.allSettled([...running])
}
