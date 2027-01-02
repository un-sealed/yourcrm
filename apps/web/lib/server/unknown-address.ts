import { headers } from "next/headers"
import { notFound } from "next/navigation"
import { logPageNotFound } from "./log"
import { PAGE_REFERENCE_HEADER, REQUESTED_PATH_HEADER } from "./request-headers"

/**
 * For the pages that catch every address no other page claims: one log line
 * with the code people see, then "page not found".
 *
 * The line is written here and not in `not-found.tsx`, because Next renders
 * that file along with every page, in case it is needed.
 */
export async function unknownAddress(): Promise<never> {
  const received = await headers()
  const reference = received.get(PAGE_REFERENCE_HEADER)
  if (reference) logPageNotFound(reference, received.get(REQUESTED_PATH_HEADER))
  notFound()
}

/** The code for the "page not found" screen of this request. */
export async function notFoundReference(): Promise<string | null> {
  return (await headers()).get(PAGE_REFERENCE_HEADER)
}
