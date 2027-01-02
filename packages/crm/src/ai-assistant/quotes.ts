/**
 * Keeps what people wrote out of error texts.
 *
 * An endpoint that refuses a request often quotes it: a private chat, CRM
 * records, or the model's reasoning. Error texts go to the server log, so the
 * quotations are cut and the endpoint's own words stay.
 *
 * What was sent is known exactly, so its runs are looked up instead of guessed
 * by pattern. Only letters and digits are compared, because the same text comes
 * back with its quotes, line breaks and accents escaped in any number of ways.
 */

/** This many letters in a row are a quotation: about four words. */
const MIN_RUN = 20

/** A shorter text is cut where the whole of it stands alone, from this length on. */
const MIN_TEXT = 4

/** An escaped character (`\n`, `\u00e4`, `\\n`), or a letter or digit. */
const LETTER = /\\+(?:u([0-9a-f]{4})|[a-z])|[\p{L}\p{N}]/giu

/** The letters and digits of a text, and where each one starts and ends in it. */
function lettersOf(text: string): { letters: string; starts: number[]; ends: number[] } {
  let letters = ""
  const starts: number[] = []
  const ends: number[] = []
  for (const match of text.matchAll(LETTER)) {
    const [found, code] = match
    const letter = code === undefined ? found : String.fromCharCode(Number.parseInt(code, 16))
    if (!/^[\p{L}\p{N}]$/u.test(letter)) continue
    letters += letter
    for (let unit = 0; unit < letter.length; unit += 1) {
      starts.push(match.index)
      ends.push(match.index + found.length)
    }
  }
  return { letters, starts, ends }
}

/** `said` without what it quotes of `sent`. */
export function withoutQuotes(said: string, sent: readonly string[]): string {
  const { letters, starts, ends } = lettersOf(said)
  const sources = [...new Set(sent.map((text) => lettersOf(text).letters))].filter(
    (source) => source.length >= MIN_TEXT,
  )
  /** Whether letter `i` belongs to the same word as the one before it. */
  const continues = (i: number) => i > 0 && i < letters.length && starts[i] === ends[i - 1]

  /** How many letters, starting with letter `i`, are a quotation of `source`. */
  const quotedFrom = (i: number, source: string): number => {
    let length = Math.min(MIN_RUN, source.length)
    if (i + length > letters.length || !source.includes(letters.slice(i, i + length))) return 0
    if (length < MIN_RUN && (continues(i) || continues(i + length))) return 0
    while (i + length < letters.length && source.includes(letters.slice(i, i + length + 1))) {
      length += 1
    }
    return length
  }

  let out = ""
  let copied = 0
  let i = 0
  while (i < letters.length) {
    const length = Math.max(0, ...sources.map((source) => quotedFrom(i, source)))
    if (length > 0) {
      out += `${said.slice(copied, starts[i])}[redacted]`
      copied = ends[i + length - 1] ?? said.length
    }
    i += Math.max(1, length)
  }
  return out + said.slice(copied)
}
