import { describe, expect, spyOn, test } from "bun:test"
import { main, MigrationError, runMigrations } from "./migrate"

/** What needs a server is in `integration/migrate.integration.test.ts`. */
describe("database/migrate command line", () => {
  async function run(args: string[], env: Record<string, string | undefined> = {}) {
    const lines: string[] = []
    const out = spyOn(console, "log").mockImplementation(
      (line: unknown) => void lines.push(String(line)),
    )
    const err = spyOn(console, "error").mockImplementation(
      (line: unknown) => void lines.push(String(line)),
    )
    try {
      return { code: await main(args, env as NodeJS.ProcessEnv), output: lines.join("\n") }
    } finally {
      out.mockRestore()
      err.mockRestore()
    }
  }

  test("an unknown option is refused before anything runs", async () => {
    const { code, output } = await run(["--stauts"])
    expect(code).toBe(2)
    expect(output).toContain("--status")
  })

  test("--status and --dry-run cannot be combined", async () => {
    expect((await run(["--status", "--dry-run"])).code).toBe(2)
  })

  test("a missing DATABASE_URL fails", async () => {
    const { code, output } = await run([])
    expect(code).toBe(1)
    expect(output).toContain("DATABASE_URL")
  })

  test("a malformed DATABASE_URL fails without printing it", async () => {
    const { code, output } = await run([], { DATABASE_URL: "postgres://app:hunter2@bad host/crm" })
    expect(code).toBe(1)
    expect(output).not.toContain("hunter2")
  })

  test("nothing listening: gives up after the startup wait and says so", async () => {
    const error = await runMigrations("postgres://app:hunter2@127.0.0.1:1/crm", {
      startupWaitMs: 0,
      log: () => {},
    }).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).code).toBe("DATABASE_UNAVAILABLE")
    expect((error as MigrationError).message).not.toContain("hunter2")
  })
})
