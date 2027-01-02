import {
  reportPermission,
  resolveReportRowScope,
  type ReportExecutionRequest,
  type ReportFilterGroup,
  type ReportFilterNode,
} from "@unsealed-crm/crm/src/reports"
import type { SearchHitListResult } from "@unsealed-crm/crm/src/search"
import { checkPermission, requirePermission } from "@unsealed-crm/permissions"
import type { ServiceContext } from "@unsealed-crm/validation"
import { McpCallError } from "./errors"
import type { McpReportsPort, McpRuntime } from "./runtime"

/**
 * Finding and naming single records, on top of the query engine.
 *
 * Reports are about numbers, so people never pick a record id there. A client
 * that wants to propose a change has to name the record, and has to know what
 * it looks like now.
 */

const RECORD_ID = { name: "id", label: "Record id", type: "text" } as const
/** The engine refuses more. */
const MAX_COLUMNS = 25

/** The same engine, with the record id described and part of every row. */
export function withRecordIds(reports: McpReportsPort): McpReportsPort {
  const describeObjects: McpReportsPort["describeObjects"] = () =>
    reports.describeObjects().map((object) => ({
      ...object,
      fields: [RECORD_ID, ...object.fields.filter((field) => field.name !== RECORD_ID.name)],
    }))

  return {
    describeObjects,
    execute: (workspaceId, request, scope) =>
      reports.execute(workspaceId, addRecordId(request), scope),
  }

  function addRecordId(request: ReportExecutionRequest): ReportExecutionRequest {
    // Counts and sums are about many records at once.
    if (request.groupBy || request.aggregations?.length) return request
    // Without a choice the engine takes its first six fields. All of them cost
    // an assistant little and save it a second call.
    const chosen = request.columns?.length
      ? request.columns
      : describeObjects()
          .find((object) => object.objectType === request.objectType)
          ?.fields.map((field) => ({ field: field.name }))
    if (!chosen) return request
    const others = chosen.filter((column) => column.field !== RECORD_ID.name)
    if (others.length >= MAX_COLUMNS) return request
    return { ...request, columns: [{ field: RECORD_ID.name }, ...others] }
  }
}

// The ids are for the filter builder on the web; the engine does not read them.
function condition(field: string, operator: string, value: string): ReportFilterNode {
  return { type: "condition", id: field, field, operator, value }
}

function group(combinator: "and" | "or", children: ReportFilterNode[]): ReportFilterGroup {
  return { type: "group", id: combinator, combinator, children }
}

/* --------------------------------- search --------------------------------- */

export type FoundRecord = {
  objectType: string
  recordId: string
  title: string
  subtitle: string | null
  snippet?: string | null
}

/** Where the name of a record is, and what tells two of the same name apart. */
const NAMES: Record<string, { match: string[]; title: string[]; subtitle: string }> = {
  person: { match: ["firstName", "lastName"], title: ["firstName", "lastName"], subtitle: "title" },
  company: { match: ["name", "domain"], title: ["name"], subtitle: "domain" },
  deal: { match: ["name"], title: ["name"], subtitle: "stage" },
  lead: {
    match: ["firstName", "lastName", "email", "companyName"],
    title: ["firstName", "lastName"],
    subtitle: "companyName",
  },
  task: { match: ["title"], title: ["title"], subtitle: "status" },
  activity: { match: ["title"], title: ["title"], subtitle: "type" },
}

const MAX_WORDS = 5

/**
 * Records whose name contains every word.
 *
 * The search index only knows what modules put into it, and today that is the
 * knowledge base alone. Answering "no such company" from it would be wrong, so
 * names are looked up in the records themselves as well. This can go once
 * records are indexed.
 */
export async function findByName(
  reports: McpReportsPort,
  ctx: ServiceContext,
  query: { text: string; object?: string; limit: number },
): Promise<FoundRecord[]> {
  const words = query.text.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS)
  const known = new Set(reports.describeObjects().map((object) => object.objectType))
  const types = Object.keys(NAMES).filter(
    (type) =>
      known.has(type) &&
      (query.object === undefined || query.object === type) &&
      checkPermission(reportPermission(ctx, "read", type)).allowed,
  )

  const lists = await Promise.all(
    types.map(async (type): Promise<FoundRecord[]> => {
      const { match, title, subtitle } = NAMES[type]!
      const everyWord = words.map((word) =>
        group(
          "or",
          match.map((field) => condition(field, "contains", word)),
        ),
      )
      const result = await reports.execute(
        ctx.workspaceId,
        {
          objectType: type,
          filter: group("and", everyWord),
          columns: [RECORD_ID.name, ...new Set([...title, subtitle])].map((field) => ({ field })),
          limit: query.limit,
        },
        resolveReportRowScope(ctx),
      )
      return result.rows.map((row) => ({
        objectType: type,
        recordId: String(row[RECORD_ID.name]),
        title: title
          .map((field) => row[field])
          .filter(Boolean)
          .join(" "),
        subtitle: typeof row[subtitle] === "string" ? row[subtitle] : null,
      }))
    }),
  )
  return takeTurns(lists).slice(0, query.limit)
}

/** One of each list in turn, so twenty people called Ann do not hide the company Annex. */
function takeTurns<T>(lists: T[][]): T[] {
  const longest = Math.max(0, ...lists.map((list) => list.length))
  return Array.from({ length: longest }, (_, turn) =>
    lists.flatMap((list) => (turn < list.length ? [list[turn]!] : [])),
  ).flat()
}

/** What the index knows first, then the names it does not know yet. */
export function mergeHits(
  indexed: SearchHitListResult["data"],
  named: FoundRecord[],
  limit: number,
): FoundRecord[] {
  const found = new Map<string, FoundRecord>()
  const hits = indexed.map((hit) => ({
    objectType: String(hit.objectType),
    recordId: String(hit.recordId),
    title: String(hit.title),
    subtitle: typeof hit.subtitle === "string" ? hit.subtitle : null,
    ...(typeof hit.snippet === "string" ? { snippet: hit.snippet } : {}),
  }))
  for (const hit of [...hits, ...named]) {
    const key = `${hit.objectType}:${hit.recordId}`
    if (!found.has(key)) found.set(key, hit)
  }
  return [...found.values()].slice(0, limit)
}

/* ------------------------------ single records ----------------------------- */

/** The same words whether it does not exist or is out of reach, so nobody can try out ids. */
function noSuchRecord(objectType: string): McpCallError {
  return new McpCallError(
    "NOT_FOUND",
    `There is no ${objectType.replaceAll("_", " ")} with this id, or this API key may not see it.`,
  )
}

/**
 * The present values of `fields` on one record, or a refusal when the caller
 * cannot see such a record.
 *
 * The person who approves decides on "was this, becomes that", and undoing the
 * change writes the old value back. Neither may depend on what a program
 * outside our control says the old value was, or on a field it did not mention.
 */
export async function currentValues(
  runtime: Pick<McpRuntime, "readRecord">,
  ctx: ServiceContext,
  objectType: string,
  recordId: string,
  fields: readonly string[],
): Promise<Record<string, unknown>> {
  requirePermission(reportPermission(ctx, "read", objectType))
  const record = await runtime.readRecord(ctx, objectType, recordId)
  if (!record) throw noSuchRecord(objectType)
  return Object.fromEntries(fields.map((name) => [name, record[name] ?? null]))
}

/** Refuses the id of a record the caller cannot see. */
export async function requireVisible(
  reports: McpReportsPort,
  ctx: ServiceContext,
  objectType: string,
  recordId: string,
): Promise<void> {
  requirePermission(reportPermission(ctx, "read", objectType))
  const { rows } = await reports.execute(
    ctx.workspaceId,
    {
      objectType,
      filter: group("and", [condition(RECORD_ID.name, "eq", recordId)]),
      columns: [{ field: RECORD_ID.name }],
      limit: 1,
    },
    resolveReportRowScope(ctx),
  )
  if (rows.length === 0) throw noSuchRecord(objectType)
}
