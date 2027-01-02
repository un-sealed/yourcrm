import type postgres from "postgres"

/**
 * One row in every table that belongs to a workspace, made from the catalog,
 * so a new table is covered without anybody thinking of it.
 *
 * All rows of a tenant share one id, and every reference and free text holds
 * the tenant's id and name. That makes the rows belong together (the deal's
 * pipeline is the tenant's pipeline) and easy to recognise in any answer.
 */
export type Tenant = {
  workspaceId: string
  /** The id of this tenant's row in every table, and of its user. */
  recordId: string
  /** The text in every column that takes free text. Lower case: some are slugs. */
  text: string
}

type Column = {
  table: string
  name: string
  type: string
  /** Neither empty nor filled by the database. */
  required: boolean
  hasDefault: boolean
  /** Must exist in another table, or must not repeat: not free to name a foreign id. */
  bound: boolean
  /** First value a CHECK (... IN (...)) on this column allows. */
  allowed: string | null
}

/** The number of every WhatsApp contact, as it is stored. */
export const PHONE = "+15550001"
/** `ai_usage.month` is always the first day of a month. */
export const MONTH = "2027-01-01"

/** Columns with a rule of their own, or whose default would hide the row from its readers. */
const SPECIAL: Readonly<Record<string, (tenant: Tenant) => unknown>> = {
  "ai_agents.status": () => "enabled",
  "ai_agents.trigger_type": () => "event",
  "ai_usage.month": () => MONTH,
  // It defaults to 0, which would hide a total over somebody else's usage.
  "ai_usage.used_tokens": () => 1,
  "booking_availability_rules.end_minute": () => 1440,
  "calendar_event_attendees.email": () => null,
  "email_threads.normalized_subject": (tenant) => tenant.text,
  "email_threads.participant_key": (tenant) => tenant.text,
  "invoices.status": () => "sent",
  "kb_articles.status": () => "published",
  "marketing_consents.marketing_consent": () => true,
  "memberships.role": () => "owner",
  "notification_preferences.quiet_hours_end": () => null,
  "notification_preferences.quiet_hours_start": () => null,
  "quotes.status": () => "sent",
  "reports.group_by": () => null,
  "sequence_enrollments.exit_reason": () => "unsubscribed",
  "webhook_subscriptions.event_names": (tenant) => [tenant.text],
  "webhook_subscriptions.target_url": (tenant) => `https://${tenant.text}.example.com`,
  "whatsapp_conversations.contact_phone": () => PHONE,
  "workflows.status": () => "enabled",
}

/** Tables with a workspace column, in alphabetical order. */
export async function tenantTables(sql: postgres.Sql): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`
    SELECT c.relname AS name
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'workspace_id'
    WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
    ORDER BY 1`
  return rows.map((row) => row.name)
}

/**
 * Fill every table for `tenant`. References that no foreign key checks get
 * `foreignId` when it is given: rows that name somebody else's records.
 */
export async function insertTenantRows(
  sql: postgres.Sql,
  tenant: Tenant,
  foreignId = tenant.recordId,
): Promise<void> {
  const { workspaceId, text } = tenant
  await sql`INSERT INTO workspaces (id, name, slug, timezone)
            VALUES (${workspaceId}, ${text}, ${text}, 'Asia/Tokyo')`

  const columns = await readColumns(sql)
  // Members are users, which belong to no workspace.
  let waiting = ["users", ...(await tenantTables(sql))]
  // Parents first. Instead of sorting the tables by their foreign keys, try
  // again whatever was refused because its parent was not there yet.
  while (waiting.length > 0) {
    const refused: string[] = []
    for (const table of waiting) {
      try {
        await insertRow(sql, columns, table, tenant, foreignId)
      } catch (err) {
        if ((err as { code?: string }).code !== "23503") throw err
        refused.push(table)
      }
    }
    if (refused.length === waiting.length) throw new Error(`cannot fill ${refused.join(", ")}`)
    waiting = refused
  }
}

/**
 * An app in the catalogue, which is the same for everybody: the apps that
 * tenants install have to be there before the tenants are.
 */
export async function insertApp(sql: postgres.Sql, id: string, text: string): Promise<void> {
  const app = { workspaceId: id, recordId: id, text }
  await insertRow(sql, await readColumns(sql), "marketplace_apps", app, id)
}

async function insertRow(
  sql: postgres.Sql,
  columns: readonly Column[],
  table: string,
  tenant: Tenant,
  foreignId: string,
): Promise<void> {
  const row = Object.fromEntries(
    columns
      .filter((column) => column.table === table)
      .map((column) => [column.name, valueFor(column, tenant, foreignId)] as const)
      .filter(([, value]) => value !== undefined),
  )
  await sql`INSERT INTO ${sql(table)} ${sql(row)}`
}

/** A fingerprint of everything the workspace owns, one entry per table. */
export async function fingerprint(
  sql: postgres.Sql,
  tables: readonly string[],
  workspaceId: string,
): Promise<Map<string, string>> {
  const parts = tables.map(
    (table) =>
      `SELECT '${table}' AS name, md5(string_agg(t::text, '|' ORDER BY t::text)) AS hash
       FROM "${table}" t WHERE workspace_id = '${workspaceId}'`,
  )
  parts.push(`SELECT 'workspaces', md5(w::text) FROM workspaces w WHERE id = '${workspaceId}'`)
  const rows = await sql.unsafe<{ name: string; hash: string }[]>(parts.join(" UNION ALL "))
  return new Map(rows.map((row) => [row.name, row.hash]))
}

async function readColumns(sql: postgres.Sql): Promise<Column[]> {
  const columns = await sql<(Omit<Column, "allowed"> & { rule: string | null })[]>`
    SELECT c.relname AS table, a.attname AS name, format_type(a.atttypid, NULL) AS type,
           a.attnotnull AND d.oid IS NULL AS required, d.oid IS NOT NULL AS "hasDefault",
           EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid
                   AND k.contype IN ('p', 'f') AND a.attnum = ANY (k.conkey))
             OR EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique
                        AND i.indnkeyatts = 1 AND i.indkey[0] = a.attnum) AS bound,
           (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
            WHERE k.conrelid = c.oid AND k.contype = 'c' AND k.conkey = ARRAY[a.attnum]
            LIMIT 1) AS rule
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
      AND c.relnamespace = 'public'::regnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''`
  return columns.map(({ rule, ...column }) => ({
    ...column,
    allowed: rule?.match(/(?:= |ARRAY\[)'([^']+)'/)?.[1] ?? null,
  }))
}

/** Undefined leaves the column to its default, or empty. */
function valueFor(column: Column, tenant: Tenant, foreignId: string): unknown {
  const special = SPECIAL[`${column.table}.${column.name}`]
  if (special) return special(tenant)
  if (column.name === "workspace_id") return tenant.workspaceId
  // Every reference and text, required or not: the rows should belong together
  // and be found by any filter.
  if (column.type === "uuid") return column.bound ? tenant.recordId : foreignId
  if (column.name === "is_primary") return true
  if (/(entity|object|record|source|subject|target)_type$/.test(column.name)) {
    return column.allowed ?? "person"
  }
  if (column.type === "text" || column.type === "character varying") {
    return column.hasDefault ? undefined : (column.allowed ?? tenant.text)
  }
  // Amounts too, or a total over somebody else's rows would still be zero.
  if (/^(numeric|bigint|integer|smallint)$/.test(column.type) && !column.hasDefault) return 1
  if (!column.required) return undefined
  switch (column.type) {
    case "jsonb":
      return {}
    case "date":
    case "timestamp with time zone":
      return new Date()
    case "boolean":
      return true
    default:
      return 1
  }
}
