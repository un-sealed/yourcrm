/**
 * Where the signed-in browser state lives. `auth.setup.ts` writes it once per
 * run; the `member` project in `playwright.config.ts` loads it so specs start
 * already signed in instead of each one driving the login form.
 *
 * Gitignored — it holds a real session cookie.
 */
export const MEMBER_STATE = "e2e/.auth/member.json"

/**
 * The demo owner `bun run db:seed` creates (`packages/database/src/seed.ts`).
 * Override both to run the suite against another environment.
 */
export const EMAIL = process.env.E2E_EMAIL ?? "admin@unsealed.local"
export const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!"

/** For specs that need a visitor without any session, whatever their project. */
export const SIGNED_OUT = { cookies: [], origins: [] }
