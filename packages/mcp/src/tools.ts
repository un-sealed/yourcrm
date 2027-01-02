import type { Session } from "@unsealed-crm/auth"
import {
  createAiCrmTools,
  AI_TOOL_DESCRIBE_OBJECTS,
  AI_TOOL_QUERY,
  type AiTool,
  type AiToolRegistry,
} from "@unsealed-crm/crm/src/ai-assistant"
import { SEARCH_OBJECT_TYPES } from "@unsealed-crm/crm/src/search"
import {
  checkPermission,
  PermissionDeniedError,
  type PermissionAction,
  type PermissionContext,
} from "@unsealed-crm/permissions"
import type { ServiceContext } from "@unsealed-crm/validation"
import { z } from "zod"
import { mcpServiceContext, requireMcpSession, type McpSession } from "./auth"
import { assertChangeFits, changeableFields, requireReferences } from "./changes"
import {
  describeMcpFailure,
  FAULT_MESSAGE,
  McpCallError,
  McpTooManyCallsError,
  McpUnknownToolError,
} from "./errors"
import { auditedArguments, isNestedTooDeep, limitResult } from "./limits"
import { currentValues, findByName, mergeHits, withRecordIds } from "./records"
import type { McpRuntime } from "./runtime"

/**
 * The MCP tool catalogue (spec 39-mcp, P0).
 *
 * A tool call is an authenticated person asking a domain service a question,
 * or proposing a change for another person to approve. It is never a query,
 * never a table, and never a write.
 *
 * ## THE FIVE PROPERTIES, and where each is implemented
 *
 * 1. NO PERMISSION BYPASS. {@link createMcpToolset}'s `call` resolves a
 *    real `Session` FIRST, derives the `ServiceContext` from it alone
 *    (`mcpServiceContext`), and checks the module's own permission before the
 *    handler runs. The handler then calls a domain service which runs its
 *    OWN `requirePermission()` and its own row scoping. Two independent
 *    gates, neither of which an argument can influence. A viewer asking
 *    `unsealed_crm_list_deals` gets `scope: "own"` from
 *    `resolveReportRowScope`, exactly as the same viewer would through the
 *    HTTP API. Asserted in `tools.test.ts`.
 *
 * 2. NO DIRECT WRITES. Every `propose_*` tool calls
 *    `AiActionProposalPort.requestAction`, which queues an
 *    `ai_action_request` and returns. That port has exactly one method, and
 *    `alwaysAsk` keeps a workspace policy written for our own agents from
 *    waving the change through. An `actorType: "agent"` context is refused by
 *    `assertHumanApprover` anyway, so a client cannot approve its own
 *    proposal even if the surface grew a way to try. `governance.test.ts`
 *    proves a proposal lands `pending` and the applier is never called.
 *
 * 3. NO TABLE ACCESS. Reads go through the ASSISTANT'S OWN tools
 *    (`createAiCrmTools`) over the reports engine: the same allowlisted,
 *    parameter-bound, row-scoped query path Ask-Your-CRM uses. This package
 *    defines no second query path, and `boundary.test.ts` asserts the
 *    database package is named nowhere in it.
 *
 * 4. UNAUTHENTICATED CALLS ARE REFUSED, uninformatively. `call` refuses
 *    before it looks the tool name up, with the constant
 *    `MCP_UNAUTHORIZED_MESSAGE`, so the refusal cannot be used to probe
 *    which tools, or which records, exist.
 *
 * 5. BOUNDED. Calls are counted per caller before anything runs, and an
 *    answer has a size limit (`limits.ts`) next to the services' row limits.
 *
 * ## Schemas
 *
 * {@link McpJsonSchema} makes `required` a REQUIRED field of the type, so
 * a parameter-less tool cannot be declared without `required: []`. That is
 * not pedantry: `ai-core` hit a live gateway rejecting a tool schema with
 * `null is not of type "array"` for exactly this omission, and the MCP
 * SDK's zod-to-JSON-Schema conversion drops `required` when no property is
 * required, which is why `server.ts` emits these schemas verbatim instead.
 *
 * ## Events
 *
 * Spec 39 §9 names `mcp.connected`, `mcp.tool_called`, `mcp.write_approved`
 * and `mcp.disconnected`. `@unsealed-crm/events` has no constants for them and
 * nothing would listen, so no domain events are emitted here. The audit row
 * below covers every call, and a proposal emits the governance events.
 */

/* ------------------------------- schemas -------------------------------- */

/**
 * A complete JSON Schema object for a tool's arguments.
 *
 * `required` is not optional at the type level ON PURPOSE — see the header.
 */
export type McpJsonSchema = {
  type: "object"
  properties: Record<string, unknown>
  required: string[]
  additionalProperties: false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Narrow an AI tool's `parameters` (a JSON Schema) into {@link McpJsonSchema}. */
function jsonSchemaOf(parameters: Record<string, unknown>): McpJsonSchema {
  return {
    type: "object",
    properties: isRecord(parameters.properties) ? parameters.properties : {},
    required: Array.isArray(parameters.required)
      ? parameters.required.filter((entry): entry is string => typeof entry === "string")
      : [],
    additionalProperties: false,
  }
}

function withoutProperty(schema: McpJsonSchema, key: string): McpJsonSchema {
  const properties = Object.fromEntries(
    Object.entries(schema.properties).filter(([name]) => name !== key),
  )
  return { ...schema, properties, required: schema.required.filter((name) => name !== key) }
}

/**
 * Refuses arguments the schema does not have. Clients may ignore the schema, and
 * leaving a name out without a word answers a question nobody asked: with "where"
 * instead of "filters", the number of won deals is the number of all deals.
 */
function requireKnownArguments(schema: unknown, value: unknown, path = ""): void {
  if (!isRecord(schema)) return
  if (Array.isArray(value)) {
    for (const entry of value) requireKnownArguments(schema.items, entry, path)
    return
  }
  const known = schema.properties
  if (!isRecord(value) || !isRecord(known) || schema.additionalProperties !== false) return
  for (const [name, entry] of Object.entries(value)) {
    if (!Object.hasOwn(known, name)) {
      const possible = Object.keys(known).join(", ")
      throw new McpCallError(
        "BAD_REQUEST",
        `There is no argument "${path}${truncate(name, 64)}". ${possible ? `Possible here: ${possible}.` : "This tool takes none."}`,
      )
    }
    requireKnownArguments(known[name], entry, `${path}${name}.`)
  }
}

const NO_ARGUMENTS: McpJsonSchema = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
}

const rationaleProperty = {
  type: "string",
  minLength: 1,
  maxLength: 4000,
  description:
    "Why this change should happen, in the words you would use to a colleague. A reviewer sees this and nothing else about your reasoning.",
}

/* -------------------------------- tools --------------------------------- */

/** What a handler is given: the caller, and nothing the caller chose. */
export type McpToolInvocation = {
  /** Workspace, actor and role, derived from the session only. */
  service: ServiceContext
  session: Session
  caller: McpSession
}

/** A tool's answer: a JSON payload for the client plus one line for the log. */
export type McpToolOutcome = {
  result: unknown
  /** Never contains record content — it goes into the audit row. */
  summary: string
}

/**
 * `read` tools answer questions; `propose` tools queue a governed change.
 * The distinction drives the permission action each one requires, and it
 * is the reason no third value exists: a tool that writes directly has no
 * access level it could declare.
 */
export type McpToolAccess = "read" | "propose"

export type McpToolDefinition = {
  name: string
  /** What people see in their assistant's list of tools. */
  title: string
  description: string
  inputSchema: McpJsonSchema
  access: McpToolAccess
  handler: (args: Record<string, unknown>, invocation: McpToolInvocation) => Promise<McpToolOutcome>
}

/* ----------------------------- permissions ------------------------------ */

/** The object MCP tool calls are audited and gated against. */
export const MCP_TOOL_OBJECT = "mcp_tool"

/**
 * The module-level gate, on top of (never instead of) the domain service's
 * own check. Reading needs `read`; proposing a change needs `run_ai` — the
 * same permission `ai-governance` requires of anything that queues an AI
 * action, so a viewer cannot propose through MCP any more than through the
 * assistant.
 */
export function mcpToolPermission(ctx: ServiceContext, access: McpToolAccess): PermissionContext {
  const action: PermissionAction = access === "read" ? "read" : "run_ai"
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object: MCP_TOOL_OBJECT,
    action,
  }
}

/** Refuses a key whose role is too weak, in words that say what would help. */
function requireToolAccess(ctx: ServiceContext, access: McpToolAccess): void {
  const wanted = mcpToolPermission(ctx, access)
  if (checkPermission(wanted).allowed) return
  throw new PermissionDeniedError(
    wanted,
    access === "propose"
      ? `This API key can only read, because its role is "${wanted.role ?? "viewer"}". To suggest changes, use a key with the role "member".`
      : undefined,
  )
}

/* ------------------------------ read tools ------------------------------ */

function requireAiTool(registry: AiToolRegistry, name: string): AiTool {
  const tool = registry.get(name)
  // Unreachable: `createAiCrmTools` registers both names. Kept as an
  // assertion rather than a `!` so a rename upstream fails loudly here.
  if (!tool) throw new Error(`assistant tool "${name}" is missing from the registry`)
  return tool
}

/** The five objects that get a first-class list tool (spec 39 §3). */
const LIST_TOOLS: { name: string; objectType: string; label: string }[] = [
  { name: "unsealed_crm_list_people", objectType: "person", label: "people (contacts)" },
  { name: "unsealed_crm_list_companies", objectType: "company", label: "companies (accounts)" },
  { name: "unsealed_crm_list_deals", objectType: "deal", label: "deals (opportunities)" },
  { name: "unsealed_crm_list_tasks", objectType: "task", label: "tasks" },
  {
    name: "unsealed_crm_list_activities",
    objectType: "activity",
    label: "activities (timeline items)",
  },
]

const SEARCH_DEFAULT_LIMIT = 20

const searchArgs = z
  .object({
    query: z.string().trim().min(1).max(255),
    object: z.enum(SEARCH_OBJECT_TYPES).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict()

const searchSchema: McpJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["query"],
  properties: {
    query: {
      type: "string",
      minLength: 1,
      maxLength: 255,
      description: "Free text. Matches names, titles and indexed record content.",
    },
    object: {
      type: "string",
      enum: [...SEARCH_OBJECT_TYPES],
      description: "Restrict to one object type. Omit to search everything readable.",
    },
    limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 20." },
  },
}

/* ----------------------------- propose tools ---------------------------- */

const proposeCreateArgs = z
  .object({
    objectType: z.string().trim().min(1).max(64),
    values: z.record(z.string(), z.unknown()),
    rationale: z.string().trim().min(1).max(4000),
    expiresInMinutes: z.number().int().min(1).optional(),
  })
  .strict()

const proposeUpdateArgs = z
  .object({
    objectType: z.string().trim().min(1).max(64),
    recordId: z.string().trim().min(1).max(128),
    after: z
      .record(z.string(), z.unknown())
      .refine((value) => Object.keys(value).length > 0, { message: "name at least one field" }),
    rationale: z.string().trim().min(1).max(4000),
    expiresInMinutes: z.number().int().min(1).optional(),
  })
  .strict()

const proposeTaskArgs = z
  .object({
    title: z.string().trim().min(1).max(255),
    dueDate: z.string().trim().min(1).max(64).optional(),
    assigneeId: z.string().trim().min(1).max(128).optional(),
    priority: z.enum(["low", "medium", "high"]).optional(),
    rationale: z.string().trim().min(1).max(4000),
  })
  .strict()

const expiresInMinutesProperty = {
  type: "integer",
  minimum: 1,
  description: "How long the proposal can be approved. Defaults to three days.",
}

function objectTypeProperty(changeable: readonly string[]) {
  return {
    type: "string",
    enum: [...changeable],
    description: `What kind of record it is. Changes are possible to: ${changeable.join(", ")}.`,
  }
}

/** " Fields: person: firstName, lastName." for the types whose rules we know. */
function fieldsHint(changeable: readonly string[], action: "create" | "update"): string {
  const known = changeable
    .map((type) => ({ type, fields: changeableFields(type, action) }))
    .filter((entry) => entry.fields.length > 0)
    .map((entry) => `${entry.type}: ${entry.fields.join(", ")}`)
  if (known.length === 0) return ""
  return ` Fields: ${known.join("; ")}. A field whose name ends in Id takes an id, never a name.`
}

function proposeCreateSchema(changeable: readonly string[]): McpJsonSchema {
  return {
    type: "object",
    additionalProperties: false,
    required: ["objectType", "values", "rationale"],
    properties: {
      objectType: objectTypeProperty(changeable),
      values: {
        type: "object",
        description: `Field values of the new record.${fieldsHint(changeable, "create")}`,
        additionalProperties: true,
      },
      rationale: rationaleProperty,
      expiresInMinutes: expiresInMinutesProperty,
    },
  }
}

function proposeUpdateSchema(changeable: readonly string[]): McpJsonSchema {
  return {
    type: "object",
    additionalProperties: false,
    required: ["objectType", "recordId", "after", "rationale"],
    properties: {
      objectType: objectTypeProperty(changeable),
      recordId: {
        type: "string",
        description: "Id of the record to change, from a list, query or search result.",
      },
      after: {
        type: "object",
        additionalProperties: true,
        description: `Only the fields that change, with their new values. A new value replaces the whole old one.${fieldsHint(changeable, "update")}`,
      },
      rationale: rationaleProperty,
      expiresInMinutes: expiresInMinutesProperty,
    },
  }
}

const proposeTaskSchema: McpJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "rationale"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 255, description: "What must be done." },
    dueDate: { type: "string", description: "ISO-8601 date or date-time." },
    assigneeId: { type: "string", description: "User id to assign to. Defaults to you." },
    priority: { type: "string", enum: ["low", "medium", "high"] },
    rationale: rationaleProperty,
  },
}

/* ------------------------------- toolset -------------------------------- */

export type McpToolset = {
  /** The catalogue, in `tools/list` order. */
  tools: readonly McpToolDefinition[]
  get(name: string): McpToolDefinition | undefined
  /** THE entrypoint. Authenticates, counts, authorizes, runs, audits. */
  call(name: string, args: Record<string, unknown>, caller: McpSession): Promise<McpToolOutcome>
}

function truncate(value: string, max = 200): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

export function createMcpToolset(runtime: McpRuntime): McpToolset {
  const reports = withRecordIds(runtime.reports)
  /**
   * The assistant's read-only registry, handed the very same reports
   * engine. Going through `createAiCrmTools` rather than the two factories
   * also inherits its gate: the registry REFUSES to hold a non-read tool,
   * so the MCP read path is provably incapable of containing a write.
   */
  const aiTools = createAiCrmTools({ reports })
  const describeTool = requireAiTool(aiTools, AI_TOOL_DESCRIBE_OBJECTS)
  const queryTool = requireAiTool(aiTools, AI_TOOL_QUERY)
  const querySchema = jsonSchemaOf(queryTool.parameters)
  const listSchema = withoutProperty(querySchema, "objectType")

  const readTools: McpToolDefinition[] = [
    {
      name: "unsealed_crm_ping",
      title: "Check the connection",
      description:
        "Check that the CRM is reachable and report who you are connected as: workspace, role and API key. Call this first if a tool refuses you.",
      inputSchema: NO_ARGUMENTS,
      access: "read",
      handler: async (_args, { service, caller }) => ({
        result: {
          pong: true,
          workspaceId: service.workspaceId,
          actorId: service.actorId,
          role: service.role ?? "viewer",
          apiKey: caller.clientName ?? null,
          canProposeChanges: checkPermission(mcpToolPermission(service, "propose")).allowed,
        },
        summary: `connected to ${service.workspaceId} as ${service.role ?? "viewer"}`,
      }),
    },
    {
      name: "unsealed_crm_describe_objects",
      title: "List record types and fields",
      description:
        "List the CRM objects this workspace can be queried on and the exact field names, types and select options on each. Call this before any list or query tool whenever you are unsure of a field name.",
      inputSchema: NO_ARGUMENTS,
      access: "read",
      handler: async (_args, { service }) => describeTool.execute(service, {}),
    },
    {
      name: "unsealed_crm_query_records",
      title: "Query records",
      description:
        "Query any CRM object: rows, or aggregates such as counts and sums. Rows carry the record id. Results are already filtered to what you are allowed to see — never claim a number is workspace-wide unless the result says the scope is 'workspace'.",
      inputSchema: querySchema,
      access: "read",
      handler: async (args, { service }) => queryTool.execute(service, args),
    },
    ...LIST_TOOLS.map(
      (entry): McpToolDefinition => ({
        name: entry.name,
        title: `List ${entry.label}`,
        description: `List ${entry.label} with optional filters, sorting and a column selection. Equivalent to unsealed_crm_query_records with objectType "${entry.objectType}". Results are filtered to what you are allowed to see.`,
        inputSchema: listSchema,
        access: "read",
        // The objectType is fixed HERE, not taken from the arguments, so
        // these tools are a narrowing of the query tool and never a widening.
        handler: async (args, { service }) =>
          queryTool.execute(service, { ...args, objectType: entry.objectType }),
      }),
    ),
    {
      name: "unsealed_crm_search",
      title: "Search by name",
      description:
        "Find records by name, title or email when you do not know their id: people, companies, leads, deals, activities and tasks, and whatever else is in the search index, such as knowledge base articles. Every word must match. Only records you may read are returned.",
      inputSchema: searchSchema,
      access: "read",
      handler: async (args, { service }) => {
        const input = searchArgs.parse(args)
        const limit = input.limit ?? SEARCH_DEFAULT_LIMIT
        const [indexed, named] = await Promise.all([
          runtime.search.search(service, { ...input, limit }),
          findByName(reports, service, { text: input.query, object: input.object, limit }),
        ])
        const data = mergeHits(indexed.data, named, limit)
        return {
          result: { data },
          summary: `search "${truncate(input.query, 60)}": ${String(data.length)} hit(s)`,
        }
      },
    },
  ]

  /**
   * Every propose tool funnels through here. One call, one port, no
   * alternative: the runtime exposes `requestAction` and nothing else that
   * can touch a record.
   */
  async function propose(
    invocation: McpToolInvocation,
    input: { after: Record<string, unknown>; [field: string]: unknown },
    describe: string,
  ): Promise<McpToolOutcome> {
    await requireReferences(runtime, invocation.service, input.after)
    const { request, mode } = await runtime.governance.requestAction(
      {
        ...invocation.service,
        // An MCP client is a machine acting for a person: the actor is the
        // person (permissions are theirs), the actor TYPE is `agent`, which
        // `assertHumanApprover` uses to refuse it any decision at all.
        actorType: "agent",
        agentId: invocation.caller.clientId,
        alwaysAsk: true,
      },
      input,
    )
    const waiting = request.status === "pending"
    return {
      result: {
        request: {
          id: request.id,
          status: request.status,
          objectType: request.objectType,
          action: request.action,
          recordId: request.recordId ?? null,
          expiresAt: request.expiresAt ?? null,
        },
        policyMode: mode,
        applied: false,
        /** Say it plainly so the model does not report a change as done. */
        note: waiting
          ? `Queued for approval. Nothing has changed yet. Somebody other than the person who made this API key has to approve it: ${runtime.approvalsUrl}`
          : "This workspace does not let AI make changes of this kind. Nothing has changed.",
      },
      summary: `${describe} -> ai_action_request ${request.id} (${String(request.status)})`,
    }
  }

  const changeable = runtime.changeableObjects

  /** The schema names the types too, but a client may ignore it. */
  function requireChangeable(objectType: string): void {
    if (changeable.includes(objectType)) return
    throw new McpCallError(
      "BAD_REQUEST",
      `Changes to "${truncate(objectType, 64)}" are not possible yet. Possible: ${changeable.join(", ")}.`,
    )
  }

  const recordTools: McpToolDefinition[] = [
    {
      name: "unsealed_crm_propose_create_record",
      title: "Suggest a new record",
      description:
        "Propose creating a CRM record. This does NOT create anything: it queues the change for a human in the workspace to approve or reject. Tell the user their approval is needed.",
      inputSchema: proposeCreateSchema(changeable),
      access: "propose",
      handler: async (args, invocation) => {
        const input = proposeCreateArgs.parse(args)
        requireChangeable(input.objectType)
        assertChangeFits(input.objectType, "create", input.values)
        return propose(
          invocation,
          {
            objectType: input.objectType,
            action: "create",
            after: input.values,
            rationale: input.rationale,
            expiresInMinutes: input.expiresInMinutes,
          },
          `propose create ${input.objectType}`,
        )
      },
    },
    {
      name: "unsealed_crm_propose_update_record",
      title: "Suggest a change to a record",
      description:
        "Propose changing fields on an existing CRM record. This does NOT change anything: it queues the change for a human to approve, next to the present values of the same fields.",
      inputSchema: proposeUpdateSchema(changeable),
      access: "propose",
      handler: async (args, invocation) => {
        const input = proposeUpdateArgs.parse(args)
        requireChangeable(input.objectType)
        assertChangeFits(input.objectType, "update", input.after)
        const before = await currentValues(
          runtime,
          invocation.service,
          input.objectType,
          input.recordId,
          Object.keys(input.after),
        )
        return propose(
          invocation,
          {
            objectType: input.objectType,
            recordId: input.recordId,
            action: "update",
            before,
            after: input.after,
            rationale: input.rationale,
            expiresInMinutes: input.expiresInMinutes,
          },
          `propose update ${input.objectType} ${input.recordId}`,
        )
      },
    },
  ]

  const taskTool: McpToolDefinition = {
    name: "unsealed_crm_propose_create_task",
    title: "Suggest a follow-up task",
    description:
      "Propose a follow-up task. This does NOT create the task: it queues it for a human to approve. Defaults the assignee to you.",
    inputSchema: proposeTaskSchema,
    access: "propose",
    handler: async (args, invocation) => {
      const input = proposeTaskArgs.parse(args)
      return propose(
        invocation,
        {
          objectType: "task",
          action: "create",
          after: {
            title: input.title,
            assigneeId: input.assigneeId ?? invocation.service.actorId,
            ...(input.dueDate === undefined ? {} : { dueDate: input.dueDate }),
            ...(input.priority === undefined ? {} : { priority: input.priority }),
          },
          rationale: input.rationale,
        },
        `propose create task "${truncate(input.title, 60)}"`,
      )
    },
  }

  const tools: readonly McpToolDefinition[] = [
    ...readTools,
    ...(changeable.length > 0 ? recordTools : []),
    ...(changeable.includes("task") ? [taskTool] : []),
  ]
  const byName = new Map(tools.map((tool) => [tool.name, tool]))

  /**
   * One audit row per call: caller, tool, arguments and outcome
   * (spec 39 §3 "audit logging", `AGENTS.md` "events + audit").
   * `source: "mcp"` makes the whole MCP surface one query. The actor is the
   * person who made the API key; `clientName` says which key it was. The tool is
   * in `after`, because the log's own record id has to be a real one.
   */
  async function audit(
    service: ServiceContext,
    caller: McpSession,
    tool: McpToolDefinition,
    args: Record<string, unknown>,
    after: Record<string, unknown>,
  ): Promise<void> {
    await runtime.audit({
      workspaceId: service.workspaceId,
      actorId: service.actorId,
      action: "tool_call",
      object: MCP_TOOL_OBJECT,
      after: {
        tool: tool.name,
        access: tool.access,
        clientId: caller.clientId,
        clientName: caller.clientName ?? null,
        role: service.role ?? "viewer",
        arguments: auditedArguments(args),
        ...after,
      },
      correlationId: service.correlationId ?? null,
      source: "mcp",
    })
  }

  async function call(
    name: string,
    args: Record<string, unknown>,
    caller: McpSession,
  ): Promise<McpToolOutcome> {
    // 1. A real session, or nothing. BEFORE the tool lookup, so a refusal
    //    says nothing about which tools — or records — exist.
    const session = requireMcpSession(caller)
    // 2. Counted whatever happens next. A call over the limit leaves no audit
    //    row: it did nothing, and a client in a loop would fill the log.
    const budget = await runtime.takeCall(caller)
    if (!budget.allowed) throw new McpTooManyCallsError(budget.retryAfterMs)
    // 3. Identity comes from the session and only from the session.
    const service = mcpServiceContext(caller, session)
    const tool = byName.get(name)
    if (!tool) throw new McpUnknownToolError(name)

    const startedAt = Date.now()
    let outcome: McpToolOutcome
    try {
      // 4. The module gate, INSIDE the try so a refusal is audited like
      //    any other outcome. The domain service runs its own check after.
      requireToolAccess(service, tool.access)
      if (isNestedTooDeep(args)) {
        throw new McpCallError("BAD_REQUEST", "The arguments are nested too deep.")
      }
      requireKnownArguments(tool.inputSchema, args)
      outcome = await tool.handler(args, { service, session, caller })
    } catch (err) {
      const { code } = describeMcpFailure(err)
      // The original failure is what the caller must see; a failure to
      // audit it is logged rather than allowed to mask it.
      await audit(service, caller, tool, args, {
        outcome: code === "FORBIDDEN" ? "denied" : "failed",
        errorCode: code,
        durationMs: Date.now() - startedAt,
      }).catch((auditErr: unknown) => runtime.onAuditFailure(auditErr))
      throw err
    }
    // A successful call is audited before it is answered: there is no
    // such thing as an unaudited success here.
    await audit(service, caller, tool, args, {
      outcome: "succeeded",
      summary: outcome.summary,
      durationMs: Date.now() - startedAt,
    }).catch((err: unknown) => {
      runtime.onAuditFailure(err)
      throw new McpCallError("INTERNAL", FAULT_MESSAGE)
    })
    return { ...outcome, result: limitResult(outcome.result) }
  }

  return { tools, get: (name) => byName.get(name), call }
}
