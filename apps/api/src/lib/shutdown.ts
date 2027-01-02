import { captureException, flushObservability, logger } from "@unsealed-crm/observability"

/**
 * Stopping without dropping anyone's request.
 *
 * Whoever stops the process (Docker, systemd) must wait longer than all of
 * this together before it kills it: give it 35 seconds.
 */

/** How long requests that are already running may take to finish. */
const DRAIN_MS = 25_000
const CLOSE_STEP_MS = 5_000
const FLUSH_MS = 2_000

let shuttingDown = false

/** True from the first stop signal on. `/ready` answers 503 then. */
export function isShuttingDown(): boolean {
  return shuttingDown
}

export type ShutdownOptions = {
  server: { readonly pendingRequests: number; stop(closeActiveConnections?: boolean): unknown }
  /** What to close once no request needs it any more, in order. */
  close: Record<string, () => Promise<unknown>>
  drainMs?: number
  exit?: (code: number) => void
}

export function createShutdown({
  server,
  close,
  drainMs = DRAIN_MS,
  exit = process.exit,
}: ShutdownOptions) {
  return async function shutdown(reason: string, exitCode = 0): Promise<void> {
    if (shuttingDown) {
      // Somebody pressed Ctrl-C again: they do not want to wait.
      if (reason === "SIGINT") exit(130)
      return
    }
    shuttingDown = true
    const startedAt = Date.now()
    logger.info("shutdown_started", { reason, pendingRequests: server.pendingRequests })

    // Refuses new connections and closes idle ones; running requests go on.
    // Its promise also waits for WebSockets, which never end by themselves,
    // so watch the request count instead and then close everything.
    void server.stop()
    while (server.pendingRequests > 0 && Date.now() - startedAt < drainMs) await Bun.sleep(50)
    const cutOff = server.pendingRequests
    void server.stop(true)

    for (const [step, run] of Object.entries(close)) {
      try {
        await withTimeout(run(), CLOSE_STEP_MS)
      } catch (err) {
        captureException(err, { msg: "shutdown_step_failed", step })
      }
    }

    logger[cutOff > 0 ? "warn" : "info"]("shutdown_finished", {
      requestsCutOff: cutOff,
      durationMs: Date.now() - startedAt,
    })
    await flushObservability(FLUSH_MS)
    exit(exitCode)
  }
}

/** Test helper: `shuttingDown` is process-wide and would leak between tests. */
export function __resetShutdown(): void {
  shuttingDown = false
}

async function withTimeout(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms)
  })
  await Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}
