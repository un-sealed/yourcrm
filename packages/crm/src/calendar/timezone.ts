/**
 * Read-side timezone rendering for the calendar module.
 *
 * Storage rule (spec 13-calendar, P0): every timestamp lands in Postgres as
 * `timestamptz` — an absolute UTC instant, never pre-converted. Rendering in
 * the workspace's local timezone (`workspaces.timezone`, IANA name such as
 * `"America/New_York"`) happens here, at read time, using only `Intl` and
 * the standard `Date` (no date library is installed in this workspace).
 *
 * This is the classic calendar bug: converting a UTC instant to "local time"
 * by string-slicing or applying a fixed offset silently rolls events onto
 * the wrong calendar day around midnight, and breaks across DST transitions.
 * `Intl.DateTimeFormat` with an explicit IANA `timeZone` is DST-aware and is
 * the only correct way to do this without a date library.
 */

export type LocalDateTimeParts = {
  year: number
  /** 1-12 */
  month: number
  day: number
  /** 0-23, workspace-local */
  hour: number
  minute: number
  /** Short weekday name, e.g. "Mon". */
  weekday: string
  /** `YYYY-MM-DD` in the workspace timezone — the calendar-day grouping key. */
  isoDate: string
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

const DAY_MS = 86_400_000

/**
 * One formatter per zone: building one costs far more than using it, and a
 * public booking page converts a few thousand times per view. Emptied when
 * full, because `Intl` accepts any mix of capitals in a name and callers
 * choose the name.
 */
const MAX_FORMATTERS = 500
const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      weekday: "short",
    })
    if (partsFormatters.size >= MAX_FORMATTERS) partsFormatters.clear()
    partsFormatters.set(timeZone, formatter)
  }
  return formatter
}

/** Whether `Intl` knows this zone, so that converting with it cannot throw. */
export function isTimeZone(value: string): boolean {
  try {
    partsFormatter(value)
    return true
  } catch {
    return false
  }
}

/**
 * Break a UTC instant into its workspace-local calendar/clock parts.
 * Throws on an invalid `isoUtc` or unknown IANA `timeZone`.
 */
export function toWorkspaceLocalParts(isoUtc: string, timeZone: string): LocalDateTimeParts {
  const date = new Date(isoUtc)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`toWorkspaceLocalParts: invalid date "${isoUtc}"`)
  }
  const parts = partsFormatter(timeZone).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? ""
  const year = Number(get("year"))
  const month = Number(get("month"))
  const day = Number(get("day"))
  // Some locales render midnight as "24" under hour12: false.
  const rawHour = Number(get("hour"))
  const hour = rawHour === 24 ? 0 : rawHour
  const minute = Number(get("minute"))
  const weekday = get("weekday")
  return { year, month, day, hour, minute, weekday, isoDate: `${year}-${pad2(month)}-${pad2(day)}` }
}

/** `"YYYY-MM-DD"` calendar-day key for the instant in the workspace timezone. */
export function localCalendarDateKey(isoUtc: string, timeZone: string): string {
  return toWorkspaceLocalParts(isoUtc, timeZone).isoDate
}

/** `"YYYY-MM-DD HH:mm"` in the workspace timezone — agenda/month-view label. */
export function formatEventDateTime(isoUtc: string, timeZone: string): string {
  const p = toWorkspaceLocalParts(isoUtc, timeZone)
  return `${p.isoDate} ${pad2(p.hour)}:${pad2(p.minute)}`
}

/** `"HH:mm"` in the workspace timezone — time-only label for timed events. */
export function formatEventTime(isoUtc: string, timeZone: string): string {
  const p = toWorkspaceLocalParts(isoUtc, timeZone)
  return `${pad2(p.hour)}:${pad2(p.minute)}`
}

export type WallClockParts = {
  year: number
  /** 1-12 */
  month: number
  day: number
  /** 0-23 */
  hour: number
  minute: number
}

/**
 * Inverse of `toWorkspaceLocalParts`: given wall-clock parts as entered by a
 * user in the workspace timezone (e.g. a form's date + time fields), return
 * the UTC instant to store.
 *
 * No `Intl` API converts a local wall-clock time to UTC directly, so this
 * takes the zone's offsets a day before and a day after, and keeps the one
 * that leads back to the same wall clock. Measuring the offset only once, at
 * the wall clock read as UTC, is an hour off for up to half a day around a
 * clock change: 09:00 in Los Angeles became 10:00 on the day the clocks go
 * forward.
 *
 * A time that happens twice (clocks go back) means the first one. A time
 * that does not happen (clocks go forward) moves on by the skipped hour:
 * 02:30 becomes 03:30.
 */
export function fromWorkspaceLocalParts(parts: WallClockParts, timeZone: string): Date {
  const wallMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
  const offsetAt = (ms: number): number => {
    const local = toWorkspaceLocalParts(new Date(ms).toISOString(), timeZone)
    return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - ms
  }
  const before = offsetAt(wallMs - DAY_MS)
  const after = offsetAt(wallMs + DAY_MS)
  const instants = [wallMs - before, wallMs - after].filter((ms) => ms + offsetAt(ms) === wallMs)
  return new Date(instants.length > 0 ? Math.min(...instants) : wallMs - before)
}
