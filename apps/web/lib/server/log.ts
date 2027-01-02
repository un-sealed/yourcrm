import { captureException, initObservability, logger } from "@unsealed-crm/observability"

/**
 * Log lines of the web server, in the format of the API's.
 *
 * Started here and not in `start.ts`: Next bundles pages apart from the start-up code, so what is
 * set up there does not reach them.
 */
initObservability({ service: "web" })

/** The part of an address that may be logged. What follows it can hold searches and tokens. */
function pathOnly(address: string): string {
  return (address.split(/[?#]/, 1)[0] || "/").slice(0, 300)
}

/** A page that broke while this server rendered it. `reference` is what the error page shows. */
export function logPageError(error: unknown, where: { path: string; route: string }): void {
  const digest = (error as { digest?: unknown } | null)?.digest
  captureException(error, {
    msg: "page_failed",
    requestId: typeof digest === "string" ? digest : undefined,
    path: pathOnly(where.path),
    route: where.route,
  })
}

/** Somebody followed an address that leads nowhere. `reference` is what the page shows. */
export function logPageNotFound(reference: string, address: string | null): void {
  logger.info("page_not_found", {
    requestId: reference,
    path: address === null ? undefined : pathOnly(address),
  })
}
