import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiFetch } from "./api-client"

/**
 * Links from our emails: a single-use token behind the "#".
 *
 * Browsers never send that part of an address, so the token is in no log of ours or of a proxy,
 * and in no Referer. Opening a link only looks at it. Mail scanners open links too, so nothing
 * is used up before somebody presses a button.
 */

/**
 * Null without a token, and undefined until the browser has had a look. Opening another link in
 * the same tab changes only the part behind the "#", so the page stays and gets the new token:
 * use it as the `key` of whatever remembers how far the person got with the old one.
 */
export function useLinkToken(): string | null | undefined {
  const [token, setToken] = useState<string | null>()
  useEffect(() => {
    const read = () => setToken(window.location.hash.slice(1) || null)
    read()
    window.addEventListener("hashchange", read)
    return () => window.removeEventListener("hashchange", read)
  }, [])
  return token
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

/**
 * A used token is worth nothing, but it has no business in the history either. The page keeps the
 * one it has, because browsers only report a new "#" when somebody goes there.
 */
export function forgetLinkToken(): void {
  const { pathname, search } = window.location
  window.history.replaceState(window.history.state, "", pathname + search)
}
