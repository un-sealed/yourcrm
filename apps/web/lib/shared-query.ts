import { useSyncExternalStore } from "react"
import { useQuery, type QueryKey, type UseQueryOptions } from "@tanstack/react-query"

const never = () => () => {}

/** False while React attaches itself to the server's HTML, true from then on. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  )
}

export type SharedQuery<T> = {
  /** Undefined until there is an answer. */
  data: T | undefined
  isPending: boolean
  isError: boolean
  refetch: () => Promise<unknown>
}

/**
 * `useQuery` for an answer that the navigation and the pages share.
 *
 * React attaches the navigation first and the page inside it a moment later,
 * on a slow device a long moment. An answer that arrives in between would be
 * in the page's very first render, which then differs from the server's HTML:
 * React reports error 418 and builds the page again. So until this part of the
 * page is attached, the answer counts as not there yet, as it was on the server.
 */
export function useSharedQuery<T>(options: UseQueryOptions<T, Error, T, QueryKey>): SharedQuery<T> {
  const hydrated = useHydrated()
  const { data, isPending, isError, refetch } = useQuery(options)
  return hydrated
    ? { data, isPending, isError, refetch }
    : { data: undefined, isPending: true, isError: false, refetch }
}
