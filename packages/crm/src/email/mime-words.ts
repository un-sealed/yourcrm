/**
 * Mail headers are ASCII, so a name such as "Jörg" travels as
 * `=?UTF-8?Q?J=C3=B6rg?=` (RFC 2047). Text that is not encoded, or encoded in
 * a way nobody can read, comes back as it was.
 */

const ENCODED_WORD = /=\?([\w.:-]+)(?:\*[\w-]*)?\?([bq])\?([^?\s]*)\?=/gi

type EncodedRun = { charset: string; bytes: number[]; raw: string }

export function decodeEmailHeaderText(value: string): string {
  // Long text is split into several words, sometimes in the middle of a
  // character. So neighbours are put together first and decoded after that.
  const parts: (string | EncodedRun)[] = []
  let end = 0
  for (const match of value.matchAll(ENCODED_WORD)) {
    const [raw, charset = "", encoding = "", text = ""] = match
    const between = value.slice(end, match.index)
    const last = parts.at(-1)
    // White space between two encoded words is only there to fold the line.
    const follows = typeof last === "object" && /^\s*$/.test(between)
    if (follows && last.charset === charset.toLowerCase()) {
      last.bytes.push(...bytesOf(encoding, text))
      last.raw += between + raw
    } else {
      if (!follows) parts.push(between)
      parts.push({ charset: charset.toLowerCase(), bytes: bytesOf(encoding, text), raw })
    }
    end = match.index + raw.length
  }
  return (
    parts.map((part) => (typeof part === "string" ? part : decode(part))).join("") +
    value.slice(end)
  )
}

function bytesOf(encoding: string, text: string): number[] {
  if (encoding.toLowerCase() === "b") return [...Buffer.from(text, "base64")]
  const plain = text
    .replace(/_/g, " ")
    .replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  return [...Buffer.from(plain, "latin1")]
}

function decode({ charset, bytes, raw }: EncodedRun): string {
  try {
    // The sender names the charset. One that does not exist throws.
    const label = charset as ConstructorParameters<typeof TextDecoder>[0]
    return new TextDecoder(label).decode(Uint8Array.from(bytes))
  } catch {
    return raw
  }
}
