import { cache } from "react"
import { getWebSettings } from "./settings"

/** What the sign-in and sign-up pages have to know before anybody is signed in. */
export type AuthOptions = {
  signupMode: "open" | "invite_only" | "closed"
  /** Without it nobody can be sent a link, so a forgotten password cannot be reset. */
  mailDelivers: boolean
}

const TIMEOUT_MS = 5_000

/**
 * The API enforces all of this itself. When it does not answer, the pages offer everything and
 * the form then says what is wrong. Asked once per page view, however many parts want to know.
 */
export const getAuthOptions = cache(async (): Promise<AuthOptions> => {
  try {
    const answer = await fetch(`${getWebSettings().API_URL}/api/v1/auth/options`, {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (answer.ok) return ((await answer.json()) as { data: AuthOptions }).data
  } catch {
    // Same as an error answer.
  }
  return { signupMode: "open", mailDelivers: true }
})
