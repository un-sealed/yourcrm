/**
 * Where the signed-in browser state lives. `auth.setup.ts` writes it once per
 * run; the `member` project in `playwright.config.ts` loads it so specs start
 * already signed in instead of each one driving the login form.
 *
 * Gitignored — it holds a real session cookie.
 */
export const MEMBER_STATE = "e2e/.auth/member.json"
