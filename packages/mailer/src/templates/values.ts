/**
 * Values that come from people (names, workspace names, notification text)
 * before they go into an email. Our address delivers these emails, so a
 * workspace called "Account locked, visit evil.example" must not be able to
 * use them to send strangers somewhere.
 */

/** Marks that reorder text and can make an address read as another one. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** One line, cut at `maxLength`. For subjects, where nothing turns text into links. */
export function oneLine(value: string, maxLength: number): string {
  const line = value
    .replace(DIRECTION_MARKS, "")
    .replace(/[\p{Cc}\s\u2028\u2029]+/gu, " ")
    .trim()
  return shorten(line, maxLength)
}

/** {@link oneLine} for the body of an email: mail apps will not turn it into a link. */
export function nameValue(value: string, maxLength = 80): string {
  return withoutAutoLinks(oneLine(value, maxLength))
}

/** Longer text, as paragraphs. Blank lines separate them, single line breaks are kept. */
export function textValue(value: string, maxLength = 1_000): string[] {
  const text = value
    .replace(DIRECTION_MARKS, "")
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n]+/gu, " ")
  return withoutAutoLinks(shorten(text.trim(), maxLength))
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "")
}

/**
 * Mail apps turn `evil.example` and `https://...` into links by themselves. An
 * invisible character inside them stops that and leaves the text readable. It
 * is the non-joiner and not the zero-width space, which allows a line break.
 */
function withoutAutoLinks(text: string): string {
  return text.replace(/:\/\//g, ":\u200c//").replace(/(?<=[\p{L}\p{N}])\.(?=\p{L}{2})/gu, ".\u200c")
}

/** Cut between characters, never inside one, and show that something is missing. */
function shorten(text: string, maxLength: number): string {
  const characters = [...text]
  if (characters.length <= maxLength) return text
  return `${characters
    .slice(0, maxLength - 1)
    .join("")
    .trimEnd()}…`
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * A link into the product: a path, or a full address on APP_URL. Anything
 * else is a mistake in our own code, so it throws. A `#fragment` survives,
 * because that is where sign-in tokens travel.
 */
export function appLink(value: string, appUrl: string): string {
  const base = new URL(appUrl)
  const url = new URL(value, base)
  if (url.origin !== base.origin || url.username !== "" || url.password !== "") {
    throw new TypeError("Links in an email may only point to APP_URL")
  }
  return url.href
}

/** "15 minutes", "2 hours", "7 days". Rounds down: a link may last longer than we say, never less. */
export function durationText(minutes: number): string {
  const whole = Math.max(1, Math.floor(minutes))
  if (whole >= 48 * 60) return count(Math.floor(whole / (24 * 60)), "day")
  if (whole >= 120 || whole === 60) return count(Math.floor(whole / 60), "hour")
  return count(whole, "minute")
}

function count(amount: number, unit: string): string {
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`
}

/** "2 January 2027 at 05:44 UTC". Names the zone, because we do not know the reader's. */
export function momentText(moment: Date): string {
  const day = moment.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
  return `${day} at ${moment.toISOString().slice(11, 16)} UTC`
}
