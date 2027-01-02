import { describe, expect, test } from "bun:test"
import { is } from "drizzle-orm"
import { getTableConfig, PgTable } from "drizzle-orm/pg-core"
import { createBaseRepository } from "./repositories"
import * as schema from "./schema"

const { auditEvents, memberships, notifications, users, workspaces } = schema

// Compile-time proof: workspace-scoped tables satisfy the BaseTable contract.
createBaseRepository(memberships)
createBaseRepository(auditEvents)
createBaseRepository(notifications)

const tables = (Object.values(schema) as unknown[])
  .filter((value): value is PgTable => is(value, PgTable))
  .map((table) => getTableConfig(table))

/** `table.column type` of every column the filter picks. */
function columnTypes(pick: (name: string) => boolean): string[] {
  return tables.flatMap((table) =>
    table.columns
      .filter((column) => pick(column.name))
      .map((column) => `${table.name}.${column.name} ${column.getSQLType()}`),
  )
}

function columns(table: object): Record<string, unknown> {
  return table as unknown as Record<string, unknown>
}

describe("database/schema", () => {
  test("foundation tables expose the BaseRecord column contract", () => {
    for (const table of [workspaces, users, memberships, auditEvents, notifications]) {
      for (const col of ["id", "createdAt", "updatedAt", "deletedAt"] as const) {
        expect(columns(table)[col], `${col} on foundation table`).toBeDefined()
      }
    }
  })

  test("workspace scoping columns exist where required", () => {
    expect(columns(memberships).workspaceId).toBeDefined()
    expect(columns(auditEvents).workspaceId).toBeDefined()
    expect(columns(notifications).workspaceId).toBeDefined()
  })

  // INTEGER ends at 2 GB and at 21,474,836.47 in cents; both were too small.
  // The comparison with the migrations is in integration/schema.integration.test.ts.
  test("sizes and money are 64-bit", () => {
    // Columns that hold cents without saying so in their name.
    const alsoMoney = ["size_bytes", "discount_value"]
    const columns = columnTypes((name) => name.endsWith("_cents") || alsoMoney.includes(name))
    expect(columns.length).toBeGreaterThan(6)
    expect(columns.filter((column) => !column.endsWith(" bigint"))).toEqual([])
  })

  test("every currency column has the same type", () => {
    const currencies = columnTypes((name) => name.endsWith("currency"))
    expect(currencies.length).toBeGreaterThan(5)
    expect(currencies.filter((column) => !column.endsWith(" varchar(8)"))).toEqual([])
  })

  test("a deal survives its pipeline and stage, a company its parent", () => {
    const onDelete = tables
      .filter((table) => table.name === "deals" || table.name === "companies")
      .flatMap((table) =>
        table.foreignKeys.map((key) => {
          const { columns: from, foreignTable } = key.reference()
          return `${table.name}.${from[0]?.name} -> ${getTableConfig(foreignTable).name}: ${key.onDelete}`
        }),
      )
    expect(onDelete.sort()).toEqual([
      "companies.parent_company_id -> companies: set null",
      "deals.pipeline_id -> pipelines: set null",
      "deals.stage_id -> pipeline_stages: set null",
    ])
  })
})
