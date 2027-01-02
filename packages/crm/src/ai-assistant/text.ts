/**
 * Text that Postgres and strict JSON parsers accept.
 *
 * Some models emit NUL or half an emoji, and cutting a long text short can
 * leave half of one too. A JSON column refuses both, and so do some AI
 * endpoints, so one such character would fail the whole answer.
 */
export function wellFormed(text: string): string {
  return text
    .replaceAll("\u0000", "")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
}
