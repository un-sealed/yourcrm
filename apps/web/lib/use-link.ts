import { useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiFetch } from "./api-client"

/**
 * Links from our emails: a single-use token behind the "#".
 *
 * Browsers never send that part of an address, so the token is in no log of ours or of a proxy,
 * and in no Referer. Opening a link only looks at it. Mail scanners open links too, so nothing
 * is used up before somebody presses a button.
 */

function onHashChange(callback: () => void): () => void {
  window.addEventListener("hashchange", callback)
  return () => window.removeEventListener("hashchange", callback)
}

/** Null without a token, and undefined until the browser has had a look. */
export function useLinkToken(): string | null | undefined {
  return useSyncExternalStore(
    onHashChange,
    () => window.location.hash.slice(1) || null,
    () => undefined,
  )
}

/** Asks the API what a link leads to. `checkPath` must be a route that leaves the link usable. */
export function useLinkCheck<T>(checkPath: string, token: string | null | undefined) {
  return useQuery({
    // The first part is logged when a query fails, so the token may not be in it.
    queryKey: ["link", checkPath, token],
    queryFn: ({ signal }) => apiFetch<T>(checkPath, { method: "POST", body: { token }, signal }),
    enabled: typeof token === "string",
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  })
}

/** A used token is worth nothing, but it has no business in the history either. */
export function forgetLinkToken(): void {
  const { pathname, search } = window.location
  window.history.replaceState(window.history.state, "", pathname + search)
}
