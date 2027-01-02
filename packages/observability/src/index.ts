import {
  createLogger,
  logLevelFromEnv,
  writeLine,
  writeToConsole,
  type LogFields,
  type Logger,
  type LoggerOptions,
  type LogLevel,
  type LogWriter,
} from "./logger"
import { describeError, scrub } from "./scrub"
import { buildSentryEvent, parseSentryDsn, SentryClient } from "./sentry"

/**
 * Logging and error reporting for every server process.
 *
 * Settings come from `process.env` and not from `@unsealed-crm/config`: a
 * process that refuses to start because its configuration is invalid still has
 * to be able to log and report exactly that.
 */

export type ObservabilityOptions = {
  /** Which process this is, e.g. `api`. On every log line and report. */
  service: string
  /** Default: `LOG_LEVEL`. */
  level?: LogLevel
  /** Default: `SENTRY_DSN`, except under `bun test`. */
  sentryDsn?: string
  /** Default: `RELEASE_VERSION`. */
  release?: string
  /** Default: `NODE_ENV`. */
  environment?: string
  /**
   * Where log lines go. Default: stdout, and stderr for warnings and errors.
   * A process that speaks a protocol on stdout must send everything to stderr.
   */
  write?: LogWriter
}

type State = {
  log: LoggerOptions
  sentry: SentryClient | null
  release?: string
  environment: string
}

function buildState(options: ObservabilityOptions): State {
  const environment = options.environment ?? process.env.NODE_ENV ?? "development"
  const release = options.release ?? (process.env.RELEASE_VERSION || undefined)
  const log: LoggerOptions = {
    level: options.level ?? logLevelFromEnv(),
    fields: { service: options.service, ...(release ? { release } : {}) },
    write: options.write ?? writeToConsole,
  }

  // A developer's own SENTRY_DSN must not receive every error that a test
  // provokes on purpose.
  const inherited = environment === "test" ? undefined : process.env.SENTRY_DSN
  const dsn = options.sentryDsn ?? inherited
  const target = dsn ? parseSentryDsn(dsn) : null
  if (dsn && !target) writeLine(log, "warn", "error_reports_disabled", { reason: "invalid DSN" })

  return {
    log,
    sentry: target
      ? new SentryClient(target, {
          onProblem: (reason) => writeLine(log, "warn", "error_report_failed", { reason }),
        })
      : null,
    release,
    environment,
  }
}

// Usable before, or without, `initObservability()`: an error while modules are
// still loading is worth a log line too.
let state = buildState({ service: "unsealed-crm" })

/** Name the process and apply its settings. Call once, first thing at start. */
export function initObservability(options: ObservabilityOptions): void {
  state = buildState(options)
}

/** The process-wide logger. Fields are scrubbed before they are written. */
export const logger: Logger = createLogger(() => state.log)

export type CaptureContext = LogFields & {
  /** Name of the log line. Default `unhandled_error`. */
  msg?: string
  /** The process is about to stop because of this error. */
  fatal?: boolean
  /**
   * Somebody outside sent this, a browser for example, and may have made it
   * up. All such reports with the same `msg` count as one kind of error.
   */
  untrusted?: boolean
}

/**
 * Log an error with its stack and causes, and send it to Sentry when a DSN is
 * set. Returns at once and never throws, so it is safe in any error path.
 *
 * Put ids in `context` (`requestId`, `jobId`), not records. Short values
 * become searchable tags in Sentry.
 */
export function captureException(error: unknown, context: CaptureContext = {}): void {
  try {
    const { msg = "unhandled_error", fatal = false, untrusted = false, ...rest } = context
    const fields = scrub(rest) as LogFields
    const errors = describeError(error)
    const [err, ...causes] = errors
    writeLine(state.log, "error", msg, {
      ...fields,
      ...(fatal ? { fatal } : {}),
      err,
      ...(causes.length > 0 ? { causes } : {}),
    })

    const { tags, extra } = splitContext(fields)
    // Our own errors are the same when they start in the same place on the
    // same route; a database error always starts inside the driver. Nothing in
    // an untrusted report may decide that: made-up names would each count as a
    // new kind and get round the limit.
    const place = err?.frames?.split("\n", 1)[0] ?? err?.message
    const kind = untrusted ? msg : [msg, fields.route, err?.type, place].join(" ")
    state.sentry?.send(
      buildSentryEvent({
        errors,
        fatal,
        tags: { ...tags, msg, service: String(state.log.fields.service) },
        extra,
        release: state.release,
        environment: state.environment,
      }),
      kind,
    )
  } catch (failure) {
    // The last resort, without the original error: it may be what cannot be
    // read, and it has not been scrubbed.
    console.error(
      JSON.stringify({ level: "error", msg: "capture_failed", err: describeError(failure)[0] }),
    )
  }
}

/** Sentry's limits on a tag: 32 characters for the name, 200 for the value. */
function splitContext(fields: LogFields) {
  const tags: Record<string, string> = {}
  const extra: LogFields = {}
  for (const [name, value] of Object.entries(fields)) {
    const isShort = ["string", "number", "boolean"].includes(typeof value)
    if (isShort && name.length <= 32 && String(value).length <= 200) tags[name] = String(value)
    else if (value !== undefined) extra[name] = value
  }
  return { tags, extra }
}

/**
 * Wait for reports that are still being sent, at most `timeoutMs`. Call it
 * last during shutdown, or the error that caused the shutdown is lost.
 */
export async function flushObservability(timeoutMs = 2_000): Promise<boolean> {
  return (await state.sentry?.flush(timeoutMs)) ?? true
}

export { REDACTED, scrub, scrubText } from "./scrub"
export type { LogFields, Logger, LogLevel, LogWriter } from "./logger"
