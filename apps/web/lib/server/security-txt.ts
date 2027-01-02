/** How long a copy of the file may be trusted. RFC 9116 asks for less than a year. */
const VALID_DAYS = 180

/**
 * `/.well-known/security.txt` (RFC 9116): where to report a security problem.
 * Null without an address, because a file without a contact helps nobody.
 */
export function securityText(email: string | null, appUrl: string, now: Date): string | null {
  if (!email) return null
  const expires = new Date(now.getTime() + VALID_DAYS * 24 * 60 * 60 * 1000)
  return [
    `Contact: mailto:${email}`,
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: en",
    `Canonical: ${new URL("/.well-known/security.txt", appUrl).toString()}`,
    "",
  ].join("\n")
}
