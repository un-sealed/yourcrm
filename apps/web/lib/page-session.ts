import { publicApiUrl } from "./env"
import { HOME_PATH, WORKSPACES_PATH } from "./next-path"
import { CURRENT_USER_PATH, handleUnauthorized, isMemberPage, leavePage } from "./session-expiry"

/**
 * Whose session, and which workspace, this page was loaded for.
 *
 * All tabs of a browser share one session, and a session is in one workspace at a time. Once
 * somebody switches in one tab, every other tab shows records of a workspace its requests no
 * longer reach. So a page belongs to the person and the workspace it was loaded for. When either
 * changes, the page is loaded afresh instead of patched: only that is sure to leave nothing of
 * the previous workspace on screen, in the query cache or in a store.
 *
 * A page hears of a change in three ways:
 *
 * - the tab where it happened tells the others (`announceSessionChange`);
 * - the API refuses a request made for another workspace, in case a sleeping tab missed that;
 * - a page the browser brings back from memory with the back button asks again.
 */
export type PageSession = { userId: string; workspaceId: string | null }

/** Goes with every request, so the API can refuse one that was made for another workspace. */
export const WORKSPACE_HEADER = "x-workspace-id"

const CHANNEL_NAME = "unsealed-crm.session"

/** These show the same address in every workspace. Everywhere else it may name a foreign record. */
const ADDRESS_STAYS_VALID = /^\/(admin|workspaces)(\/|$)/

/** Unknown until the API has said who is signed in. */
let page: PageSession | null = null
let channel: BroadcastChannel | null = null
let watching = false

export function workspaceHeaders(): Record<string, string> {
  return page?.workspaceId ? { [WORKSPACE_HEADER]: page.workspaceId } : {}
}

/** Takes every answer of `/auth/me`. The first one says what this page belongs to. */
export function rememberSession(now: PageSession): void {
  const first = page === null
  page ??= now
  if (!isMemberPage()) return
  if (now.userId !== page.userId || now.workspaceId !== page.workspaceId) startAfresh()
  else if (first && now.workspaceId === null) goToWorkspaces()
}

/** Takes the code of every refused request. */
export function handleRefusal(code: string): void {
  if (!isMemberPage()) return
  if (code === "WORKSPACE_CHANGED") startAfresh()
  if (code === "NO_WORKSPACE") goToWorkspaces()
}

/** Somebody signed in or out here, or moved to another workspace: the other tabs have to know. */
export function announceSessionChange(): void {
  watchSession()
  channel?.postMessage("changed")
}

/** Starts with the first request, so that nothing is missed while the page is still loading. */
export function watchSession(): void {
  if (watching || typeof window === "undefined") return
  watching = true
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(CHANNEL_NAME)
    channel.onmessage = () => void checkAgain()
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void checkAgain()
  })
}

async function checkAgain(): Promise<void> {
  if (!isMemberPage()) return
  // Requests are under way, and nobody can tell which workspace they reached.
  if (page === null) return startAfresh()
  try {
    const answer = await fetch(`${publicApiUrl()}${CURRENT_USER_PATH}`, {
      credentials: "include",
      cache: "no-store",
    })
    if (answer.status === 401) return void handleUnauthorized(CURRENT_USER_PATH)
    if (answer.ok) rememberSession(sessionOf(await answer.json()))
  } catch {
    // No connection. The next request that gets through finds out.
  }
}

export function sessionOf(answer: unknown): PageSession {
  const { data } = answer as { data: { user: { id: string }; workspaceId?: string | null } }
  return { userId: data.user.id, workspaceId: data.workspaceId ?? null }
}

function startAfresh(): void {
  const { pathname, search } = window.location
  leavePage(ADDRESS_STAYS_VALID.test(pathname) ? pathname + search : HOME_PATH)
}

function goToWorkspaces(): void {
  if (!window.location.pathname.startsWith(WORKSPACES_PATH)) leavePage(WORKSPACES_PATH)
}
