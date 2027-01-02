import { useEffect, useState } from "react"
import { useCurrentUser } from "./use-me"

/**
 * Saved views of the list pages, kept in this browser.
 *
 * They hold search words and filter values, which are customer data. So they belong to one
 * person in one workspace and do not follow anybody into another.
 */
export function viewsKey(key: string, owner: { userId: string; workspaceId: string }): string {
  return `${key}:${owner.workspaceId}:${owner.userId}`
}

export function readSavedViews<View extends { id: string }>(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
  owner: { userId: string; workspaceId: string },
): View[] {
  try {
    const ownKey = viewsKey(key, owner)
    let raw = storage.getItem(ownKey)
    if (raw === null) {
      // From before views were kept per workspace: they go to whoever opens the page first.
      raw = storage.getItem(key)
      if (raw === null) return []
      storage.setItem(ownKey, raw)
      storage.removeItem(key)
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (view): view is View =>
        typeof view === "object" && view !== null && typeof (view as View).id === "string",
    )
  } catch {
    return []
  }
}

/** The views, and a function that replaces them. Empty until it is known who is signed in. */
export function useSavedViews<View extends { id: string }>(
  key: string,
): [View[], (next: View[]) => void] {
  const me = useCurrentUser().data
  const userId = me?.id
  const workspaceId = me?.workspaceId
  const [views, setViews] = useState<View[]>([])

  useEffect(() => {
    if (!userId || !workspaceId) return
    setViews(readSavedViews<View>(window.localStorage, key, { userId, workspaceId }))
  }, [key, userId, workspaceId])

  const save = (next: View[]) => {
    setViews(next)
    if (!userId || !workspaceId) return
    try {
      window.localStorage.setItem(
        viewsKey(key, { userId, workspaceId }),
        JSON.stringify(next),
      )
    } catch {
      // Private mode etc: views stay in memory until the page is left.
    }
  }
  return [views, save]
}
