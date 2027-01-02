import { bigint, date, integer, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core"
import { workspaces } from "./core"

/**
 * AI spend tables. Migration `0450_ai_usage.sql`, whose header explains why
 * the meter is its own table and not a sum over the run tables.
 *
 * Neither table has the BaseRecord columns: these are counters and a
 * setting, not business records, and nothing here is ever soft-deleted.
 */

/** `actor_id` for usage nobody can be named for (a run without an owner). */
export const AI_USAGE_UNKNOWN_ACTOR = "00000000-0000-0000-0000-000000000000"

/** Tokens used per workspace, UTC calendar month and person. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** First day of the UTC month, `YYYY-MM-01`. */
    month: date("month", { mode: "string" }).notNull(),
    /** `users.id`. Plain uuid, no FK, like every actor column. */
    actorId: uuid("actor_id").notNull(),
    usedTokens: bigint("used_tokens", { mode: "number" }).notNull().default(0),
    /** What this person started in the current short window. */
    windowStartedAt: timestamp("window_started_at", { withTimezone: true }),
    windowRequests: integer("window_requests").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "ai_usage_pkey", columns: [t.workspaceId, t.month, t.actorId] })],
)

export type AiUsageRow = typeof aiUsage.$inferSelect

/** Replaces the installation's monthly allowance for one workspace. */
export const aiWorkspaceLimits = pgTable("ai_workspace_limits", {
  workspaceId: uuid("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  /** 0 = no limit. */
  monthlyTokenLimit: bigint("monthly_token_limit", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
})

export type AiWorkspaceLimitRow = typeof aiWorkspaceLimits.$inferSelect
