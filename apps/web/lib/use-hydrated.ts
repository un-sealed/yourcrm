import { useSyncExternalStore } from "react"

const neverChanges = () => () => undefined

/**
 * False while the server renders and while React takes over its HTML, true right after that.
 *
 * React takes a page over part by part, and the frame around it is first. What the frame has loaded
 * by then sits in the shared query cache, so a later part that shows it at once differs from the HTML
 * the server sent, and React throws that part away and builds it again (error 418). Ask for this
 * before showing anything the frame loads as well.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  )
}
