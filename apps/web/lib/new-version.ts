/**
 * After a deploy the files of the previous version are gone. A tab that was
 * open the whole time then fails to load the next part of the app, and a
 * reload is all it needs.
 */

const RELOADED_AT = "unsealed-crm-reloaded-at"

/** One reload repairs it. If it does not, the page has to say so instead of reloading forever. */
const PAUSE_MS = 5 * 60_000

const MISSING_PART =
  /Loading (CSS )?chunk|Failed to load chunk|dynamically imported module|Importing a module script failed/i

export function isMissingPart(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === "ChunkLoadError" || MISSING_PART.test(error.message)
}

export type ReloadDependencies = {
  storage: () => Pick<Storage, "getItem" | "setItem">
  now: () => number
  online: () => boolean
  reload: () => void
}

/** True when the page is now reloading. Never twice within a few minutes. */
export function createReloadOnce({ storage, now, online, reload }: ReloadDependencies) {
  return (): boolean => {
    // Offline the same files are missing for another reason, and a reload would lose the page.
    if (!online()) return false
    try {
      const last = Number(storage().getItem(RELOADED_AT) ?? 0)
      if (now() - last < PAUSE_MS) return false
      storage().setItem(RELOADED_AT, String(now()))
    } catch {
      // Without storage nobody would notice a loop, so the person decides.
      return false
    }
    reload()
    return true
  }
}

export const reloadOnce = createReloadOnce({
  storage: () => window.sessionStorage,
  now: () => Date.now(),
  online: () => navigator.onLine,
  reload: () => window.location.reload(),
})
