import { describe, expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { applicationNameOf, closeDb, getDb, poolOptions } from "./client"

/** What needs a server is in `integration/client.integration.test.ts`. */
describe("database/client", () => {
  test("pool settings come from the environment", () => {
    const options = poolOptions(
      { DATABASE_POOL_MAX: 3, DATABASE_STATEMENT_TIMEOUT_MS: 1500 },
      "unsealed-crm-test",
    )
    expect(options.max).toBe(3)
    expect(options.connection).toEqual({
      application_name: "unsealed-crm-test",
      statement_timeout: 1500,
    })
    expect(options.connect_timeout).toBeGreaterThan(0)
    expect(options.idle_timeout).toBeGreaterThan(0)
  })

  test("each process gets a name of its own", () => {
    expect(applicationNameOf("/app/apps/api/src/index.ts")).toBe("unsealed-crm-api")
    expect(applicationNameOf("/app/apps/worker/dist/index.js")).toBe("unsealed-crm-worker")
    expect(applicationNameOf("apps/mcp/src/index.ts")).toBe("unsealed-crm-mcp")
    expect(applicationNameOf("/app/packages/database/src/seed-demo.ts")).toBe(
      "unsealed-crm-seed-demo",
    )
    expect(applicationNameOf(undefined)).toBe("unsealed-crm")
    expect(applicationNameOf(`/x/${"y".repeat(100)}.ts`).length).toBe(63)
  })

  test("closing a pool that was never opened does nothing", async () => {
    await closeDb()
  })

  test("while one database is open, nobody is handed it for another one", async () => {
    await closeDb()
    const first = getDb("postgres://127.0.0.1:9/first")
    expect(getDb()).toBe(first)
    expect(getDb("postgres://127.0.0.1:9/first")).toBe(first)
    expect(() => getDb("postgres://127.0.0.1:9/second")).toThrow("connected to another database")
    await closeDb()
    expect(getDb("postgres://127.0.0.1:9/second")).not.toBe(first)
    await closeDb()
  })

  test("a test that names no database does not reach the developer's own", async () => {
    await closeDb()
    const named = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
    try {
      const error: unknown = await getDb()
        .execute(sql`SELECT 1`)
        .catch((e: unknown) => e)
      expect(Bun.inspect(error)).toContain("ECONNREFUSED")
    } finally {
      if (named !== undefined) process.env.DATABASE_URL = named
      await closeDb()
    }
  })
})
