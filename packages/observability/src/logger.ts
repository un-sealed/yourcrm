import { scrub } from "./scrub"

/**
 * One JSON object per line: `time`, `level`, `msg`, `service`, then whatever
 * fields the caller adds. `msg` is a fixed snake_case name to search for, and
 * everything variable goes into the fields.
 */

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const
export type LogLevel = (typeof LOG_LEVELS)[number]
export type LogFields = Record<string, unknown>
/** Where finished lines go. */
export type LogWriter = (line: string, level: LogLevel) => void

export type LoggerOptions = {
  /** Lines below this level are dropped. */
  level: LogLevel
  /** Added to every line, e.g. the service name and release. */
  fields: LogFields
  write: LogWriter
}

export type Logger = Record<LogLevel, (msg: string, fields?: LogFields) => void>

/** Warnings and errors on stderr, the rest on stdout. */
export const writeToConsole: LogWriter = (line, level) => {
  if (level === "warn" || level === "error") console.error(line)
  else console.log(line)
}

/** `LOG_LEVEL`, or `info` when it is unset or not a level. */
export function logLevelFromEnv(value = process.env.LOG_LEVEL): LogLevel {
  return LOG_LEVELS.find((level) => level === value) ?? "info"
}

/**
 * `options` is a function so the shared `logger` follows later changes made by
 * `initObservability()`, whatever order modules were imported in.
 */
export function createLogger(options: () => LoggerOptions): Logger {
  const log =
    (level: LogLevel) =>
    (msg: string, fields: LogFields = {}) => {
      const current = options()
      if (LOG_LEVELS.indexOf(level) < LOG_LEVELS.indexOf(current.level)) return
      writeLine(current, level, msg, scrub(fields) as LogFields)
    }
  return { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") }
}

/** Write one line. `fields` must be scrubbed already. */
export function writeLine(
  { fields: shared, write }: LoggerOptions,
  level: LogLevel,
  msg: string,
  fields: LogFields,
): void {
  const fixed = { time: new Date().toISOString(), level, msg, ...shared }
  // The fixed fields are spread twice: first for their place at the start of
  // the line, last so a caller's field cannot replace them. A search for
  // `level: error` must find every error.
  write(JSON.stringify({ ...fixed, ...fields, ...fixed }), level)
}
