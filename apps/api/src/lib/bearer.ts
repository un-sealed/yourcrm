/** The credential in an `Authorization: Bearer …` header, or null. */
export function bearerTokenFrom(header: string | null | undefined): string | null {
  if (!header?.toLowerCase().startsWith("bearer ")) return null
  return header.slice("bearer ".length).trim() || null
}
