/**
 * The header that tells a browser to save a file, or to show it, and under
 * which name (RFC 6266).
 *
 * The name was typed by somebody, so it never goes into the header as it is:
 * a quote or a line break in it could add parameters or whole headers. Old
 * clients get a plain ASCII version, everybody else the real name,
 * percent-encoded (RFC 8187).
 */
export function contentDisposition(type: "attachment" | "inline", fileName: string): string {
  const name =
    fileName
      // Half a surrogate pair cannot be encoded.
      .replace(/\p{Cs}/gu, "\ufffd")
      .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
      .trim() || "file"
  const ascii = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\x20-\x7e]+/g, "_")
    .replace(/["\\%;/]/g, "_")
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
