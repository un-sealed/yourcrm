/**
 * Request headers `proxy.ts` adds for the page that is about to render. It sets them on every
 * page request, so a value sent by a visitor never gets through.
 */
export const NONCE_HEADER = "x-nonce"

/** Path and query of the address the visitor asked for. */
export const REQUESTED_PATH_HEADER = "x-unsealed-requested-path"

/** Code of this page request. "Page not found" shows it, and the log line about it has it too. */
export const PAGE_REFERENCE_HEADER = "x-unsealed-page-reference"
