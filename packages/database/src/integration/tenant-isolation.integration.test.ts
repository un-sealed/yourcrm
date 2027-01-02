import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { readdirSync } from "node:fs"
import { getTableName, sql } from "drizzle-orm"
import type { PgTable } from "drizzle-orm/pg-core"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"
import { personEmails } from "../schema/people"
import {
  fingerprint,
  insertApp,
  insertTenantRows,
  MONTH,
  PHONE,
  tenantTables,
  type Tenant,
} from "./tenant-rows"

/**
 * One workspace can neither read nor change what belongs to another.
 *
 * Every function of every repository is called three times with the ids and
 * texts of the VICTIM's rows (also as the parents of new rows):
 *  1. as the STRANGER, before the victim exists,
 *  2. as the STRANGER, after: the answer must be the same as before (so
 *     nothing of the victim is in it, not even in a count) and the victim's
 *     rows must be untouched,
 *  3. as the VICTIM: the call must reach the rows. Without this a call with
 *     bad arguments would look safe.
 * Functions that take an input make 1 and 2 once more with the stranger's own
 * records as parents. Otherwise the check of the parent would refuse the call
 * and hide that the row itself is not checked.
 * The stranger has rows too, and they name the victim's ids wherever no
 * foreign key forbids it, as if somebody had guessed them.
 *
 * The functions and their parameters are read from the code. A new function
 * is tested without doing anything, or fails (3) until ARGUMENTS says how to
 * call it.
 */

const VICTIM: Tenant = { workspaceId: randomUUID(), recordId: randomUUID(), text: "only-a" }
const STRANGER: Tenant = { workspaceId: randomUUID(), recordId: randomUUID(), text: "only-b" }
/** A workspace without any rows: what an answer looks like when nothing was found. Also an app nobody installed. */
const NOBODY = randomUUID()

type Argument = string | number | boolean | object | ((workspaceId: string) => unknown)

const { recordId: id, text } = VICTIM
const now = new Date()
const everyone = { type: "group", id: "root", combinator: "and", children: [] }

/** Arguments for functions that do nothing useful with the general ones of `argumentFor`. */
const ARGUMENTS: Readonly<Record<string, Readonly<Record<string, Argument>>>> = {
  "Activities.create": { input: { type: "note" } },
  "Activities.update": { input: { type: "note" } },
  "Ai.recordRun": {
    input: {
      ...{ id: randomUUID(), outcome: "succeeded", latencyMs: 1, toolCallCount: 0 },
      ...{ promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    },
  },
  "AiAgents.createRun": { input: { triggerType: "event" } },
  "AiAgents.updateRun": { when: "queued" },
  "AiGovernance.claimRequestApply": { claim: { claimedBy: id, claimedAt: now } },
  "AiGovernance.claimRequestRevert": { claim: { claimedBy: id, claimedAt: now } },
  "AiGovernance.createPolicy": { input: { action: "delete" } },
  "AiGovernance.createRequest": { input: { action: "create", actorId: id } },
  "AiGovernance.recordDecision": {
    input: { requestId: id, decision: "approved", approverId: id },
  },
  "AiUsage.addTokens": { input: { month: MONTH, tokens: 1 } },
  "AiUsage.countRequest": { input: { month: MONTH, windowSeconds: 300 } },
  "AiUsage.readWorkspace": { month: MONTH },
  "AiUsage.setLimit": { monthlyTokenLimit: 5 },
  "ApiWebhooks.createApiKey": {
    input: { role: "member", scope: "api", rawKey: "new-a", lastFour: "1234" },
  },
  "ApiWebhooks.createDeliveryIfAbsent": {
    input: { subscriptionId: id, eventId: id, eventName: text, body: text, maxAttempts: 1 },
  },
  "ApiWebhooks.createSubscription": { input: { eventNames: ["person.created"], secret: "new-a" } },
  "ApiWebhooks.claimDelivery": { attempt: 1 },
  "ApiWebhooks.recordDeliveryAttempt": {
    input: {
      status: "succeeded",
      attempt: { attempt: 1, statusCode: 200, durationMs: 1 },
      at: now,
    },
  },
  "ApiWebhooks.recordSubscriptionOutcome": {
    outcome: { at: now, status: "succeeded", failed: false },
  },
  "Automation.attachTagByName": { target: { entityType: "person", entityId: NOBODY } },
  "Automation.claimRunStep": { input: { runId: id, stepIndex: 1, actionType: text } },
  "Automation.create": { input: { actions: [{ type: "add_tag" }] } },
  "Automation.updateRun": { attempt: 1 },
  "Automation.updateTargetField": {
    target: { entityType: "person", entityId: id },
    field: "title",
  },
  "BookingLinks.listBusyIntervals": {
    link: { id, ownerId: id },
    fromUtc: new Date("2000-01-01"),
    toUtc: new Date("2100-01-01"),
  },
  "BookingLinks.replaceRules": { rules: [{ dayOfWeek: 1, startMinute: 0, endMinute: 60 }] },
  "Calling.advanceStatus": { next: { status: "completed", occurredAt: now } },
  "Companies.clearOtherPrimaries": { keepId: NOBODY },
  "ConversationIntelligence.createAnalysis": {
    input: { subjectType: "email_thread", analysisType: "sentiment" },
  },
  "ConversationIntelligence.updateAnalysis": { when: "queued" },
  "ConversationIntelligence.createTranscript": { input: { subjectType: "call", source: "manual" } },
  "ConversationIntelligence.listAnalyses": {
    opts: (workspaceId) => ({ workspaceId, subjectTypes: ["email_thread"] }),
  },
  "ConversationIntelligence.listTranscripts": { subjectType: "email_thread" },
  "CustomerSuccess.accounts.create": { input: { companyId: NOBODY } },
  "CustomFieldDefinitions.create": { input: { fieldType: "text" } },
  "CustomObjects.createRecord": { input: { fieldValues: {} } },
  "Dashboards.addWidget": { input: { type: "metric" } },
  "Dashboards.repositionWidget": { input: { positionX: 0, positionY: 0 } },
  "Dashboards.updateWidget": { input: { type: "metric" } },
  "DataRequest.create": { input: { kind: "export" } },
  "DataRequest.markStatus": { status: "fulfilled" },
  "Email.attachFile": { file: { fileId: id, mimeType: text, sizeBytes: 7 } },
  "Email.findThreadByMatch": { match: { normalizedSubject: text, participantKey: text } },
  "Email.findThreadIdsByMessageIds": { messageIds: [text] },
  "EventOutbox.add": { input: { eventId: "new-a", event: {} } },
  "Integrations.deleteCredential": { kind: "api_key" },
  "Files.findUpload": { actorId: id },
  "Files.confirmUpload": { draftUntil: now },
  "Files.giveUp": { discardAfter: now },
  "Files.extendUpload": { discardAfter: now },
  "Files.reserveUpload": {
    input: { sizeBytes: 1 },
    options: { limitBytes: 1_000_000, discardAfter: now },
  },
  "Files.setDeleted": { deleted: true },
  "Integrations.markWebhookEvent": { status: "processed" },
  "Integrations.putCredential": { input: { connectionId: id, kind: "api_key", secret: text } },
  "Integrations.readCredentialSecret": { kind: "api_key" },
  "Invoices.recordPayment": { input: { amountCents: 1 } },
  "KbArticle.setStatus": { status: "archived" },
  "MarketingCampaigns.setStatus": { status: "sending", extra: {} },
  "MarketingConsent.upsert": { input: { personId: id, marketingConsent: true } },
  "MarketingRecipients.prepareRecipients": {
    params: (workspaceId) => ({ workspaceId, campaignId: id, segmentFilter: everyone }),
  },
  "MarketingSegments.evaluate": { filter: everyone },
  "MarketingSegments.recordEvaluation": { memberCount: 7 },
  "Marketplace.createGrants": { scopes: [{ object: "person", action: "delete" }] },
  "Marketplace.createInstallation": { input: { appId: NOBODY } },
  "People.clearOtherPrimaries": { table: personEmails, keepId: NOBODY },
  "Portal.createGrant": { input: { scopeType: "company", scopeId: NOBODY } },
  "Products.replacePrices": { prices: [{ currency: "USD", unitAmount: 1 }] },
  "Quotes.create": { input: { expiresAt: "2030-01-01" } },
  "Quotes.update": { input: { expiresAt: "2030-01-01" } },
  "Reports.execute": { request: { objectType: "person" } },
  "SalesSequences.claimStepRun": { input: { enrollmentId: id, stepIndex: 1, stepType: "email" } },
  "SalesSequences.findActiveEnrollmentsByTarget": { target: { personId: id } },
  "SalesSequences.findSuppression": { target: { personId: id } },
  "SalesSequences.replaceSteps": { steps: [{ stepType: "wait", waitDays: 1 }] },
  "Search.query": { opts: (workspaceId) => ({ workspaceId, query: text, objects: ["person"] }) },
  "Search.removeByRecord": { objectType: "person" },
  "Search.upsert": { input: { objectType: "person", recordId: id, title: text } },
  "SupportTicket.addComment": { actorId: id },
  "UnifiedInbox.findItem": { channel: "email" },
  "UnifiedInbox.findItemState": { channel: "email" },
  "UnifiedInbox.listItems": {
    opts: (workspaceId) => ({
      workspaceId,
      channels: ["email", "whatsapp", "call"],
      scope: { kind: "own", actorId: id },
    }),
  },
  "UnifiedInbox.upsertItemState": { channel: "email" },
  "WhatsApp.applyMessageStatus": { status: "read" },
  "WhatsApp.findConversationByPhone": { contactPhone: PHONE },
  "WhatsApp.findOrCreateConversation": { input: { connectionId: id, contactPhone: PHONE } },
  "WhatsApp.recordInboundMessage": {
    input: { conversationId: id, direction: "inbound", providerMessageId: text },
  },
  "WorkspaceSettings.createInvite": { input: { role: "member" } },
  "WorkspaceSettings.expiredInviteCount": { now: new Date("2100-01-01") },
  "WorkspaceTeam.addMember": { membershipId: NOBODY, teamRole: "member" },
}

/** A workspace keeps its last owner, so its only member is refused until there is another. */
const ADD_OWNER = `INSERT INTO memberships (workspace_id, user_id, role)
  SELECT workspace_id, '${STRANGER.recordId}', 'owner' FROM memberships`

/**
 * What is done to the victim's rows first, so that there is something left to
 * do. The condition that limits it to the victim's workspace is added.
 */
const FIRST: Readonly<Record<string, string>> = {
  "ApiWebhooks.recordDeliveryAttempt":
    "UPDATE webhook_deliveries SET status = 'delivering', attempt_count = 1",
  "Automation.updateRun": "UPDATE workflow_runs SET status = 'running', attempts = 1",
  "Email.attachFile": "UPDATE email_attachments SET file_id = NULL",
  "Files.confirmUpload": "UPDATE files SET status = 'pending'",
  "Files.giveUp": "UPDATE files SET status = 'pending'",
  "Files.findUpload": `UPDATE files SET created_by = '${id}'`,
  "Files.purge": "UPDATE files SET deleted_at = now()",
  "Files.extendUpload": "UPDATE files SET status = 'pending'",
  "Files.usedBytes": "UPDATE files SET size_bytes = 7",
  "MarketingRecipients.prepareRecipients": "DELETE FROM campaign_recipients",
  "WorkspaceSettings.deactivateMember": ADD_OWNER,
  "WorkspaceSettings.updateMemberRole": ADD_OWNER,
}

type AnyFunction = (...args: unknown[]) => unknown
type Target = {
  name: string
  parameters: string[]
  run: AnyFunction
  table: string | null
  /** The input names the caller's own records instead of the victim's. */
  ownParents: boolean
}

/** Takes the workspace inside its input. */
const WORKSPACE_IN_INPUT = [
  "AiUsage.addTokens",
  "AiUsage.countRequest",
  "Portal.createMagicLink",
  "Portal.createSession",
]

/** Look in every workspace on purpose: the jobs that recover AI work, and the system admin's list. */
const EVERY_WORKSPACE = [
  "AiAgents.listStuckRuns",
  "AiUsage.listWorkspaces",
  "ConversationIntelligence.listStuckAnalyses",
]

describe.skipIf(!TEST_DATABASE_URL)("tenant isolation (integration)", () => {
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database
  let tables: string[]
  let targets: Target[]
  const before = new Map<string, string>()

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1, onnotice: () => {} })
    db = getDb(database.url)
    tables = await tenantTables(admin)
    targets = await findTargets()
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${NOBODY}, 'nobody', 'nobody')`
    await insertApp(admin, STRANGER.recordId, STRANGER.text)
    await insertApp(admin, VICTIM.recordId, VICTIM.text)
    await insertApp(admin, NOBODY, "not-installed")
    await insertTenantRows(admin, STRANGER, VICTIM.recordId)
    for (const target of targets) {
      before.set(label(target), (await call(target, STRANGER.workspaceId)).answer)
    }
    await insertTenantRows(admin, VICTIM)
  }, 120_000)

  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  /** One call that leaves no trace: what it answered, and whether the victim's rows changed. */
  async function call(
    target: Target,
    workspaceId: string,
  ): Promise<{ answer: string; changed: string[] }> {
    const args = target.parameters.map((name) => argumentFor(target, name, workspaceId))
    let answer = ""
    let changed: string[] = []
    const undo = new Error("undo")
    try {
      await db.transaction(async (tx) => {
        const connection = tx as unknown as Database
        const first = /\.restore$/.test(target.name)
          ? `UPDATE ${target.table} SET deleted_at = now()`
          : FIRST[target.name]
        if (first) {
          await tx.execute(sql`${sql.raw(first)} WHERE workspace_id = ${VICTIM.workspaceId}`)
        }
        const untouched = await fingerprint(asSql(connection), tables, VICTIM.workspaceId)
        try {
          answer = describeAnswer(
            await connection.transaction((inner) => target.run(inner, ...args) as Promise<unknown>),
          )
        } catch (err) {
          // The driver's own error says why, drizzle's wrapper only repeats the query.
          const reason = err instanceof Error && err.cause instanceof Error ? err.cause : err
          answer = `refused: ${describeAnswer(reason instanceof Error ? reason.message : reason)}`
        }
        const now = await fingerprint(asSql(connection), tables, VICTIM.workspaceId)
        changed = [...now]
          .filter(([name, hash]) => untouched.get(name) !== hash)
          .map(([name]) => name)
        throw undo
      })
    } catch (err) {
      if (err !== undo) throw err
    }
    return { answer, changed }
  }

  test("a stranger gets the same answers as if the other workspace did not exist", async () => {
    const leaks: string[] = []
    for (const target of targets) {
      const { answer, changed } = await call(target, STRANGER.workspaceId)
      const expected = before.get(label(target))
      if (answer !== expected) leaks.push(`${label(target)} answers ${answer}, before: ${expected}`)
      if (changed.length > 0) leaks.push(`${label(target)} changes ${changed.join(", ")}`)
    }
    expect(leaks).toEqual([])
    // Finding no functions would pass too.
    expect(targets.length).toBeGreaterThan(500)
  }, 120_000)

  test("the same calls reach the rows when their owner makes them", async () => {
    const withoutEffect: string[] = []
    for (const target of targets.filter(({ ownParents }) => !ownParents)) {
      const { answer, changed } = await call(target, VICTIM.workspaceId)
      if (changed.length > 0) continue
      const nothing = (await call(target, NOBODY)).answer
      // The stored secret is no real one: failing to open it means it was found.
      const found = !answer.startsWith("refused") || answer.includes("tampered ciphertext")
      if (answer === nothing || !found) withoutEffect.push(`${target.name}: ${answer}`)
    }
    expect(withoutEffect).toEqual([])
  }, 120_000)
})

function asSql(connection: Database): postgres.Sql {
  const unsafe = async (text: string) => [...(await connection.execute(text))]
  return { unsafe } as unknown as postgres.Sql
}

/** The answer as text, without what differs from call to call. */
function describeAnswer(value: unknown): string {
  const known = [VICTIM, STRANGER].flatMap(({ workspaceId, recordId }) => [workspaceId, recordId])
  return (
    JSON.stringify(value, (_key, part: unknown) =>
      part instanceof Map ? [...part] : part instanceof Set ? [...part] : part,
    )
      ?.replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[.\d]*(Z|\+00)/g, "<time>")
      .replace(/"publicId":"\w{24}"/, '"publicId":"<random>"')
      // Base64, which has no hyphen: the victim's own "only-a" stays visible.
      .replace(/"(secret(?:Ciphertext|Iv|AuthTag))":"[\w+/=]+"/g, '"$1":"<random>"')
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (id) => (known.includes(id) ? id : "<id>")) ??
    "undefined"
  )
}

async function findTargets(): Promise<Target[]> {
  const directory = new URL("../repositories/", import.meta.url).pathname
  const found: Target[] = []
  const add = (path: string, repository: object) => {
    const table = "table" in repository ? getTableName(repository.table as PgTable) : null
    for (const [name, member] of Object.entries(repository)) {
      if (typeof member === "function") {
        const parameters = parametersOf(member as AnyFunction)
        // Without a workspace to limit it to, a function is one of the
        // exceptions that tenant-isolation.test.ts lists with the reason.
        const limited = parameters.some((name) => /^(workspaceId|opts|params|scope)$/.test(name))
        if (!limited && !WORKSPACE_IN_INPUT.includes(`${path}.${name}`)) continue
        if (EVERY_WORKSPACE.includes(`${path}.${name}`)) continue
        const target = {
          name: `${path}.${name}`,
          parameters,
          run: (member as AnyFunction).bind(repository),
          table,
        }
        found.push({ ...target, ownParents: false })
        if (parameters.some(isInput)) found.push({ ...target, ownParents: true })
      } else if (isRepository(member)) {
        add(`${path}.${name}`, member)
      }
    }
  }
  for (const file of readdirSync(directory)
    .filter((name) => /-repository\.ts$/.test(name))
    .sort()) {
    const exported = (await import(directory + file)) as Record<string, unknown>
    for (const [name, create] of Object.entries(exported)) {
      if (!/^create\w+(Repository|Reader)$/.test(name) || name === "createBaseRepository") continue
      const path = name.replace(/^create|Repository$/g, "")
      add(path, (create as () => object)())
    }
  }
  return found
}

function label({ name, ownParents }: Target): string {
  return ownParents ? `${name} (own parents)` : name
}

function isInput(parameter: string): boolean {
  return /^(input|patch)$/.test(parameter)
}

function isRepository(member: unknown): member is object {
  return (
    typeof member === "object" &&
    member !== null &&
    Object.values(member).some((part) => typeof part === "function") &&
    "findById" in member
  )
}

/** `["workspaceId", "id"]` for `async findById(db, workspaceId, id) {...}`. */
function parametersOf(fn: AnyFunction): string[] {
  const source = fn.toString()
  const names: string[] = []
  let depth = 0
  let current = ""
  for (const char of source.slice(source.indexOf("(") + 1)) {
    if (depth === 0 && (char === "," || char === ")")) {
      names.push((current.split("=")[0] ?? "").trim())
      current = ""
      if (char === ")") break
      continue
    }
    if ("([{".includes(char)) depth += 1
    if (")]}".includes(char)) depth -= 1
    current += char
  }
  return names.slice(1).filter((name) => name !== "")
}

/** What a parameter with this name is given: the victim's ids and texts, in the caller's workspace. */
function argumentFor(target: Target, name: string, workspaceId: string): unknown {
  const given = ARGUMENTS[target.name]?.[name]
  if (typeof given === "function") return given(workspaceId)
  if (isInput(name)) {
    const fields = { ...everyField(), ...(given as object) }
    // Only the parameter decides the workspace, whatever the input says.
    const inInput = WORKSPACE_IN_INPUT.includes(target.name) ? workspaceId : VICTIM.workspaceId
    const parent = target.ownParents ? STRANGER.recordId : id
    return {
      ...Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [key, value === id ? parent : value]),
      ),
      workspaceId: inInput,
    }
  }
  if (given !== undefined) return given
  if (name === "workspaceId") return workspaceId
  if (name === "scope") return { workspaceId, kind: "own", actorId: id, ...everyFilter() }
  if (/^(opts|params)$/.test(name)) return { workspaceId, limit: 50, ...everyFilter() }
  if (/^(actorId|visibleTo|onlyIf\w*|limit)$/.test(name)) return undefined
  // Ids that somebody else gave out are text here.
  if (/^(external|message|provider\w*)Id$/.test(name)) return text
  if (/Ids$/.test(name)) return [id]
  if (/^id$|Id$/.test(name)) return id
  if (/^(object|source|subject|target)Type$/.test(name)) return "person"
  if (/^(at|now)$|At$/.test(name)) return now
  if (/^(counters|delta)$/.test(name)) return {}
  return text
}

/** Filters that match the victim's rows, for every list: unknown ones are ignored. */
function everyFilter(): Record<string, unknown> {
  const names = ["bookingLinkId", "campaignId", "formId", "objectId", "subjectId", "userId"]
  return {
    ...Object.fromEntries(names.map((name) => [name, id])),
    personIds: [id],
    companyIds: [id],
    subjectType: "person",
    scope: { kind: "own", actorId: id },
  }
}

/** A row that names the victim's records as its parents, for every create and update. */
function everyField(): Record<string, unknown> {
  const parents = [
    ...["accountId", "agentId", "appId", "authorId", "callId", "categoryId", "companyId"],
    ...["connectionId"],
    ...["conversationId", "objectId", "ownerId", "parentRunId", "personId", "pipelineId"],
    ...[
      "policyId",
      "portalIdentityId",
      "requestId",
      "requesterId",
      "runId",
      "scopeId",
      "segmentId",
    ],
    ...["sequenceId", "sourceId", "stageId", "subjectId", "subscriptionId", "targetId"],
    ...["templateId", "threadId", "userId", "workflowId"],
  ]
  const texts = ["displayName", "fileName", "firstName", "key", "keyPrefix", "label", "name"]
  texts.push("number", "pluralName", "sku", "slug", "storageKey", "subject", "title", "tokenHash")
  texts.push("body", "bodyText", "content", "text", "triggerEventId", "providerEventId")
  texts.push("appVersion", "instructions", "inviteeName", "model", "providerId")
  texts.push("relationshipType", "type")
  return {
    ...Object.fromEntries(parents.map((name) => [name, id])),
    ...Object.fromEntries(texts.map((name) => [name, "new-a"])),
    direction: "inbound",
    email: "new-a@example.com",
    emailAddress: "new-a@example.com",
    durationMinutes: 30,
    endAt: now,
    endsAt: now,
    expiresAt: now,
    fromNumber: "+15550002",
    inviteeEmail: "new-a@example.com",
    inviteeTimezone: "UTC",
    objectType: "person",
    phone: "+15550002",
    renewalDate: "2030-01-01",
    role: "user",
    sourceType: "person",
    startAt: now,
    startsAt: now,
    subjectType: "person",
    targetType: "company",
    targetUrl: "https://new-a.example.com",
    toNumber: "+15550002",
    triggerEvent: "person.created",
    url: "https://new-a.example.com",
    values: {},
  }
}
