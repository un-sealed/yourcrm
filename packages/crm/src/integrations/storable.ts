function storableText(text: string): string {
  return text.replaceAll("\0", "").replace(/\p{Cs}/gu, "\uFFFD")
}

/**
 * Make what a stranger sent storable.
 *
 * Postgres refuses a whole row over one U+0000, and a jsonb value also over
 * half of an emoji that was cut in two. Whoever writes an email or calls a
 * webhook chooses those characters, and nobody can see them, so they must not
 * decide whether the message arrives.
 */
export function toStorable<T>(value: T): T {
  const clean = (part: unknown): unknown => {
    if (typeof part === "string") return storableText(part)
    if (Array.isArray(part)) return part.map(clean)
    // Dates and the like are not text and stay what they are.
    if (part === null || typeof part !== "object" || !isPlainObject(part)) return part
    return Object.fromEntries(
      Object.entries(part).map(([key, entry]) => [storableText(key), clean(entry)]),
    )
  }
  return clean(value) as T
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
