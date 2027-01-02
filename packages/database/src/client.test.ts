import { describe, expect, test } from "bun:test"
import { applicationNameOf, closeDb, poolOptions } from "./client"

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
})
