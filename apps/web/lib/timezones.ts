/**
 * Timezone choices for pickers: every IANA zone the runtime knows, labelled
 * with its current UTC offset so "Asia/Kolkata" also reads "UTC+05:30".
 * Underscores become spaces in labels so a search for "new york" matches;
 * the stored value is always the canonical IANA name.
 */
export type TimezoneOption = { value: string; label: string }

const FALLBACK_ZONES = [
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Madrid",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
]

/**
 * Chromium's ICU still lists some zones under their pre-rename IANA names,
 * so a search for "Kolkata" found nothing there. Both names are valid
 * everywhere; we always offer (and store) the current one.
 */
const RENAMED_ZONES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Godthab": "America/Nuuk",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
  "Pacific/Enderbury": "Pacific/Kanton",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Louisville": "America/Kentucky/Louisville",
}

/** The current IANA name for a zone that may be listed under an old one. */
export function currentZoneName(zone: string): string {
  return RENAMED_ZONES[zone] ?? zone
}

/** All IANA zone names (current spellings), UTC first. Short list on old runtimes. */
export function listTimezones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] }
  let zones: string[]
  try {
    zones = intl.supportedValuesOf?.("timeZone") ?? []
  } catch {
    zones = []
  }
  if (zones.length === 0) zones = FALLBACK_ZONES
  const names = new Set(zones.map(currentZoneName))
  names.delete("UTC")
  return ["UTC", ...[...names].sort()]
}

/** "UTC+05:30" for a zone at `at`; "UTC" for zero offset; null if unknown. */
export function utcOffsetLabel(zone: string, at: Date = new Date()): string | null {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value
    if (part === undefined) return null
    // "GMT", "GMT+00:00" (runtime-dependent), "GMT+05:30", "GMT-03:00"
    return part === "GMT" || part === "GMT+00:00" ? "UTC" : part.replace("GMT", "UTC")
  } catch {
    return null
  }
}

/** Picker options; `current` is kept even if the runtime does not list it. */
export function timezoneOptions(current?: string | null, at: Date = new Date()): TimezoneOption[] {
  const zones = listTimezones()
  if (current && !zones.includes(current)) zones.unshift(current)
  return zones.map((zone) => {
    const offset = utcOffsetLabel(zone, at)
    const name = zone.replace(/_/g, " ")
    return { value: zone, label: offset === null || zone === "UTC" ? name : `${name} (${offset})` }
  })
}
