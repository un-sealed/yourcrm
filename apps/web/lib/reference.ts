/** No 0/O, 1/I/L or U: people read these out on the phone. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ"

/**
 * A short code such as `K7QM-3XRD` that stands on an error page and, letter
 * for letter, in the server log, so that one can be found from the other.
 */
export function newReference(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const letters = Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("")
  return `${letters.slice(0, 4)}-${letters.slice(4)}`
}
