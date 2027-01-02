import { apiFetchRaw } from "./api-client"
import { announceSessionChange } from "./page-session"
import { cancelSignOut, expectSignOut } from "./session-expiry"

/** Ends the session in every tab. Rejects when it is still there. */
export async function signOut(): Promise<void> {
  expectSignOut()
  try {
    await apiFetchRaw("/api/v1/auth/logout", { method: "POST" })
  } catch (error) {
    cancelSignOut()
    throw error
  }
  announceSessionChange()
  // A full page load, so that no record this person had open stays in the tab's memory.
  window.location.assign("/login")
}
