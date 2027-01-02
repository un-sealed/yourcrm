import { describe, expect, test } from "bun:test"
import { eq, sql } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { deals } from "../schema/deals"
import { people } from "../schema/people"
import { keyset, type KeysetOptions } from "./keyset"

const WS = "11111111-1111-4111-8111-111111111111"
const ROW = "22222222-2222-4222-8222-222222222222"

function render(options: Partial<KeysetOptions>) {
  const { after, orderBy } = keyset({
    by: [people.createdAt],
    id: people.id,
    order: "desc",
    within: eq(people.workspaceId, WS),
    ...options,
  })
  const dialect = new PgDialect()
  const text = (part: Parameters<PgDialect["sqlToQuery"]>[0]) =>
    dialect.sqlToQuery(part).sql.replace(/\s+/g, " ")
  return {
    after: after === undefined ? undefined : text(after),
    orderBy: orderBy.map(text),
  }
}

/** That the pages add up is shown in `integration/pagination.integration.test.ts`. */
describe("database/keyset", () => {
  test("the first page has no condition, but is already ordered by id as well", () => {
    expect(render({})).toEqual({
      after: undefined,
      orderBy: ['"people"."created_at" desc', '"people"."id" desc'],
    })
    expect(render({ cursor: "" }).after).toBeUndefined()
  })

  test("later pages compare whole rows with the cursor row, inside the workspace", () => {
    expect(render({ cursor: ROW }).after).toBe(
      '("people"."created_at", "people"."id") < (SELECT "people"."created_at", "people"."id" ' +
        'FROM "people" WHERE ("people"."id" = $1 and "people"."workspace_id" = $2))',
    )
    expect(render({ cursor: ROW, order: "asc" }).after).toContain(") > (SELECT")
  })

  test("a cursor that is not an id matches nothing instead of failing in Postgres", () => {
    expect(render({ cursor: "abc" }).after).toBe("false")
    expect(render({ cursor: `${ROW}' OR 1=1` }).after).toBe("false")
  })

  test("a column that may be empty gets its nulls compared first", () => {
    const nullable = render({
      by: [deals.amount],
      id: deals.id,
      within: eq(deals.workspaceId, WS),
      cursor: ROW,
    })
    expect(nullable.after).toContain('("deals"."amount" IS NULL) < (SELECT')
    expect(nullable.after).toContain('"deals"."amount" IS NOT DISTINCT FROM (SELECT')
  })

  test("a list can be sorted by an expression", () => {
    const page = render({ by: [sql`(${people.title} IS NULL)`, people.createdAt], cursor: ROW })
    expect(page.orderBy).toHaveLength(3)
    expect(page.after).toStartWith(
      '(("people"."title" IS NULL), "people"."created_at", "people"."id")',
    )
  })
})
