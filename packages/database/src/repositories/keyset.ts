import { and, asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm"

/**
 * Cursor pagination, shared by every list that hands out a `nextCursor`.
 *
 * The cursor is the id of the last row of the previous page. Where that row
 * stands in the order is looked up by the same statement, because
 *  - the value would have to travel through a JS `Date`, which stops at
 *    milliseconds. Rows written by one transaction all carry the same
 *    microsecond timestamp: with a rounded position the next page would skip
 *    the rest of them;
 *  - a list can then be sorted by any column without putting its values in
 *    the cursor.
 *
 * A cursor that names no row the caller may see (deleted for good, another
 * workspace's, not an id at all) has nothing after it: that page is empty.
 */
export type KeysetOptions = {
  /** What the list is sorted by, most significant first. */
  by: readonly [AnyColumn | SQL<unknown>, ...(AnyColumn | SQL<unknown>)[]]
  /** The table's id: decides between rows that are equal in `by`. */
  id: AnyColumn
  order: "asc" | "desc"
  cursor?: string | null | undefined
  /** Who may use a row as cursor, normally the workspace condition. */
  within: SQL | undefined
}

export type Keyset = {
  /** Add to the WHERE conditions. Undefined on the first page. */
  after: SQL | undefined
  orderBy: SQL[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Whether Postgres will read this as a uuid; anything else fails the query. */
export function isUuid(value: string): boolean {
  return UUID.test(value)
}

export function keyset({ by, id, order, cursor, within }: KeysetOptions): Keyset {
  const direction = order === "asc" ? asc : desc
  const orderBy = [...by, id].map((key) => direction(key))
  if (!cursor) return { after: undefined, orderBy }
  if (!isUuid(cursor)) return { after: sql`false`, orderBy }

  const beyond = sql.raw(order === "asc" ? ">" : "<")
  const list = (keys: readonly (AnyColumn | SQL<unknown>)[]) => sql.join([...keys], sql`, `)
  const atCursor = (...keys: (AnyColumn | SQL<unknown>)[]) =>
    sql`(SELECT ${list(keys)} FROM ${id.table} WHERE ${and(eq(id, cursor), within)})`

  const [first] = by
  if (by.length === 1 && isNullableColumn(first)) {
    // Comparing with NULL gives NULL, and Postgres sorts NULL as if it were
    // larger than every value: compare "is it null" first, then the value.
    const isNull = sql`(${first} IS NULL)`
    const after = sql`(${isNull} ${beyond} ${atCursor(isNull)} OR (
      ${isNull} = ${atCursor(isNull)} AND (
        ${first} ${beyond} ${atCursor(first)} OR (
          ${first} IS NOT DISTINCT FROM ${atCursor(first)} AND ${id} ${beyond} ${atCursor(id)}))))`
    return { after, orderBy }
  }
  // One comparison of whole rows, so an index on the same columns can start
  // reading at the cursor instead of walking past all earlier pages.
  return { after: sql`(${list([...by, id])}) ${beyond} ${atCursor(...by, id)}`, orderBy }
}

function isNullableColumn(key: AnyColumn | SQL<unknown>): key is AnyColumn {
  return "notNull" in key && key.notNull === false
}
