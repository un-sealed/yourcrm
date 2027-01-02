/**
 * Request headers `proxy.ts` adds for the page that is about to render. It sets them on every
 * page request, so a value sent by a visitor never gets through.
 */
export const NONCE_HEADER = "x-nonce"

/** Path and query of the address the visitor asked for. */
export const REQUESTED_PATH_HEADER = "x-unsealed-requested-path"
