import { defineConfig } from "@playwright/test"

import { MEMBER_STATE } from "./e2e/auth-state"

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  },
  // Phase 0 assumes `bun run dev` (or start) is already running, plus the API
  // on :4000 — CI will start them (see Phase 0b CI agent). No webServer block
  // yet so local runs stay explicit: `bun run dev & bunx playwright test`.
  projects: [
    // Signs in once and writes the session to disk.
    { name: "setup", testMatch: /auth\.setup\.ts/ },

    // Everything behind the app shell. Reusing one stored session keeps the
    // login form out of every spec and off the clock.
    {
      name: "member",
      dependencies: ["setup"],
      use: { storageState: MEMBER_STATE },
      testIgnore: [/auth\.setup\.ts/, /portal\.spec\.ts/],
    },

    // The customer portal is deliberately exercised signed out: its specs
    // assert that a visitor with no session is bounced and shown no data.
    // Handing it the member session would test the opposite of the point.
    {
      name: "anonymous",
      testMatch: /portal\.spec\.ts/,
    },
  ],
})
