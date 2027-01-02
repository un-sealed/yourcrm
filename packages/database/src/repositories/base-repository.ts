import { and, eq, isNull, or, type SQL } from "drizzle-orm"
import type { PgColumn, PgTable, PgTableWithColumns } from "drizzle-orm/pg-core"
import type { Database } from "../client"
import { isUuid, keyset } from "./keyset"

export type ListOptions = {
  workspaceId: string
  limit?: number
  /** `nextCursor` of the previous page. */
  cursor?: string
  order?: "asc" | "desc"
  /** Extra AND conditions (filters) supplied by the domain service. */
  where?: SQL[]
}

/**
 * Structural interface for workspace-scoped business tables. Any Drizzle
 * pgTable exposing the BaseRecord columns (see schema/base.ts) satisfies
 * it — no per-table generics needed, so queries stay fully typed.
 */
export type BaseTable = PgTableWithColumns<{
  name: string
  schema: string | undefined
  columns: {
    id: PgColumn
    workspaceId: PgColumn
    createdAt: PgColumn
    updatedAt: PgColumn
    deletedAt: PgColumn
    updatedBy: PgColumn
  }
  dialect: "pg"
}>

/**
 * Record visibility: rows that `actorId` owns, created or (tasks) is
 * assigned — the SQL side of `recordScopeFor` in @unsealed-crm/permissions.
 */
export function ownedBy(columns: PgColumn[], actorId: string): SQL {
  const parts = columns.map((column) => eq(column, actorId))
  const combined = parts.length === 1 ? parts[0] : or(...parts)
  if (!combined) throw new Error("ownedBy: no ownership columns")
  return combined
}

/** An id in the input names no live record of the workspace. The API answers 404. */
export class ReferenceNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(what: string) {
    super(`${what} not found`)
    this.name = "ReferenceNotFoundError"
  }
}

/**
 * Check an id before it is stored as a reference. A foreign key only proves
 * that the row exists somewhere: it must be a live row of the same workspace.
 */
export async function assertReference(
  db: Database,
  table: BaseTable,
  workspaceId: string,
  id: string | null | undefined,
  what: string,
): Promise<void> {
  if (id === null || id === undefined) return
  const row = isUuid(id) ? await createBaseRepository(table).findById(db, workspaceId, id) : null
  if (!row) throw new ReferenceNotFoundError(what)
}

/**
 * Check the parent of a row before the row is added to it. Like
 * `assertReference`, but a deleted parent will do: an AI answer or a webhook
 * may still arrive for something that was deleted a moment ago. Whether a
 * deleted parent takes new rows is up to the service.
 */
export async function assertSameWorkspace(
  db: Database,
  table: PgTable & { id: PgColumn; workspaceId: PgColumn },
  workspaceId: string,
  id: string | null | undefined,
  what: string,
): Promise<void> {
  if (id === null || id === undefined) return
  const rows = isUuid(id)
    ? await db
        .select({ id: table.id })
        .from(table as PgTable)
        .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
        .limit(1)
    : []
  if (rows.length === 0) throw new ReferenceNotFoundError(what)
}

/**
 * Workspace-scoped repository with soft-delete filtering, cursor pagination
 * and audit-ready CRUD. Domain repositories wrap this for concrete tables.
 */
export function createBaseRepository(table: BaseTable) {
  return {
    table,

    async list(db: Database, opts: ListOptions) {
      const limit = Math.min(Math.max(opts.limit ?? 25, 1), 200)
      const inWorkspace = eq(table.workspaceId, opts.workspaceId)
      const page = keyset({
        by: [table.createdAt],
        id: table.id,
        order: opts.order ?? "desc",
        cursor: opts.cursor,
        within: inWorkspace,
      })
      const rows = await db
        .select()
        .from(table)
        .where(and(inWorkspace, isNull(table.deletedAt), page.after, ...(opts.where ?? [])))
        .orderBy(...page.orderBy)
        .limit(limit + 1)
      const hasMore = rows.length > limit
      const data = hasMore ? rows.slice(0, limit) : rows
      const last = data[data.length - 1] as { id: unknown } | undefined
      const nextCursor = hasMore ? String(last?.id ?? "") : null
      return { data, pagination: { nextCursor, limit } }
    },

    async findById(db: Database, workspaceId: string, id: string) {
      const rows = await db
        .select()
        .from(table)
        .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId), isNull(table.deletedAt)))
        .limit(1)
      return rows[0] ?? null
    },

    async softDelete(db: Database, workspaceId: string, id: string, actorId?: string) {
      const where = and(eq(table.id, id), eq(table.workspaceId, workspaceId))
      if (actorId) {
        await db.update(table).set({ deletedAt: new Date(), updatedBy: actorId }).where(where)
      } else {
        await db.update(table).set({ deletedAt: new Date() }).where(where)
      }
    },

    /** `onlyIf` narrows the restore (record visibility); a miss restores nothing. */
    async restore(db: Database, workspaceId: string, id: string, onlyIf?: SQL) {
      await db
        .update(table)
        .set({ deletedAt: null })
        .where(
          and(eq(table.id, id), eq(table.workspaceId, workspaceId), ...(onlyIf ? [onlyIf] : [])),
        )
    },
  }
}
