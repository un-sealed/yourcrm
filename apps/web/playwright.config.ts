import { defineConfig } from "@playwright/test"

import { MEMBER_STATE } from "./e2e/auth-state"

/** Specs about people who are not signed in. */
const SIGNED_OUT_SPECS = [/portal\.spec\.ts/, /signed-out\.spec\.ts/, /server-settings\.spec\.ts/]

/**
 * Runs against servers that are already up: the API and the web app, with a
 * seeded database. `server-settings.spec.ts` also starts copies of the built
 * web app itself, so run `bun run build` before the suite.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  },
  projects: [
    // Signs in once and writes the session to disk.
    { name: "setup", testMatch: /auth\.setup\.ts/ },

    // Everything behind the app shell. Reusing one stored session keeps the
    // login form out of every spec and off the clock.
    {
      name: "member",
      dependencies: ["setup"],
      use: { storageState: MEMBER_STATE },
      testIgnore: [/auth\.setup\.ts/, ...SIGNED_OUT_SPECS],
    },

    // Specs that assert what a visitor without a session gets to see. Handing
    // them the member session would test the opposite of the point.
    { name: "anonymous", testMatch: SIGNED_OUT_SPECS },
  ],
})
