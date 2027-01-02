import { sql } from "drizzle-orm"
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core"

/**
 * Installation-wide AI provider connections (0420_system_admin_ai.sql).
 *
 * A saved OpenAI-compatible endpoint — base URL, sealed API key, model —
 * managed by system admins. At most one row is active and it serves every
 * workspace; with none, the AI modules fall back to the `AI_*` environment.
 * No workspace column on purpose: the provider is a property of the
 * installation. The key is sealed with the integrations cipher;
 * `secretHint` is the only key-derived value that leaves the repository.
 */
export const aiConnections = pgTable(
  "ai_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    name: varchar("name", { length: 120 }).notNull(),
    baseUrl: varchar("base_url", { length: 500 }).notNull(),
    model: varchar("model", { length: 200 }).notNull(),
    secretAlgorithm: varchar("secret_algorithm", { length: 32 }).notNull().default("aes-256-gcm"),
    secretKeyVersion: varchar("secret_key_version", { length: 32 }).notNull(),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretAuthTag: text("secret_auth_tag").notNull(),
    secretHint: varchar("secret_hint", { length: 64 }).notNull(),
    isActive: boolean("is_active").notNull().default(false),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    lastTestOk: boolean("last_test_ok"),
    lastTestMessage: text("last_test_message"),
  },
  () => [
    uniqueIndex("ai_connections_active_uidx")
      .on(sql`(TRUE)`)
      .where(sql`is_active AND deleted_at IS NULL`),
  ],
)

export type AiConnectionRow = typeof aiConnections.$inferSelect

/** What system admins changed. `audit_events` needs a workspace; these have none. */
export const systemAuditEvents = pgTable(
  "system_audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid("actor_id"),
    action: varchar("action", { length: 64 }).notNull(),
    object: varchar("object", { length: 64 }).notNull(),
    recordId: uuid("record_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    correlationId: varchar("correlation_id", { length: 128 }),
  },
  (t) => [index("system_audit_events_created_idx").on(t.createdAt.desc().nullsFirst())],
)
