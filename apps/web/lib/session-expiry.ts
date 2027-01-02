import { publicApiUrl } from "./env"
import { loginPath } from "./next-path"

/**
 * What happens in the browser when a session ends while someone is working: they go to the
 * sign-in page and come back to the same place afterwards.
 */

/**
 * Pages that need a member's session. Public pages have none to lose, and the customer portal
 * has a session of its own with its own sign-in page.
 */
const MEMBER_PAGES = /^\/(app|admin|onboarding|workspaces)(\/|$)/

export function isMemberPage(): boolean {
  return typeof window !== "undefined" && MEMBER_PAGES.test(window.location.pathname)
}

export const CURRENT_USER_PATH = "/api/v1/auth/me"

/** If the browser stays (someone answered "stay" to keep unsaved text), ask again after this. */
const RETRY_AFTER_MS = 10_000

let leaving = false

/** From here on a 401 is expected and must not start a second trip to the sign-in page. */
export function expectSignOut(): void {
  leaving = true
}

/** Signing out failed, so the session is still there. */
export function cancelSignOut(): void {
  leaving = false
}

/**
 * Opens `url` with a full page load, not a client-side navigation: nothing of this session may
 * stay in memory. A page sends many requests that fail for the same reason; only the first acts.
 */
export function leavePage(url: string): void {
  if (leaving) return
  leaving = true
  goTo(url)
}

function goTo(url: string): void {
  window.location.assign(url)
  setTimeout(() => {
    leaving = false
  }, RETRY_AFTER_MS)
}

/** Called for every 401 the API answers. */
export async function handleUnauthorized(path: string): Promise<void> {
  if (leaving || !isMemberPage()) return
  leaving = true

  // One endpoint saying 401 does not prove the session is gone. Leaving anyway would bounce
  // between the sign-in page, which sees a valid session, and this page, forever.
  if (path !== CURRENT_USER_PATH && !(await sessionHasEnded())) {
    leaving = false
    return
  }
  const { pathname, search, hash } = window.location
  goTo(loginPath(pathname + search + hash))
}

async function sessionHasEnded(): Promise<boolean> {
  try {
    const answer = await fetch(`${publicApiUrl()}${CURRENT_USER_PATH}`, {
      credentials: "include",
      cache: "no-store",
    })
    return answer.status === 401
  } catch {
    return false
  }
}
