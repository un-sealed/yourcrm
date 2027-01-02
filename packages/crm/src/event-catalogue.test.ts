import { beforeAll, describe, expect, test } from "bun:test"
import { EventBus, eventEnvelopeSchema, UnavailableEvents } from "@unsealed-crm/events"
import {
  captureEvents,
  createFakeAiUsageStore,
  makeServiceContext,
  makeSession,
} from "@unsealed-crm/testing"
import { createActivitiesService } from "./activities/service"
import { createStubAiProvider } from "./ai-assistant/providers/stub-ai-provider"
import { createAiAssistantService } from "./ai-assistant/service"
import { createAiToolRegistry } from "./ai-assistant/tools"
import { createAiGovernanceService } from "./ai-governance/service"
import { createAiSpendGuard } from "./ai-usage/guard"
import { SUBSCRIBABLE_EVENT_NAMES } from "./api-webhooks/event-names"
import { toWorkflowConditionRecord } from "./automation/conditions"
import { WORKFLOW_TRIGGER_EVENTS } from "./automation/schemas"
import { createWorkflowAutomationService } from "./automation/service"
import { describeWorkflowTrigger } from "./automation/triggers"
import { createBookingLinksService } from "./booking-links/service"
import { createCalendarService } from "./calendar/service"
import { createCallingService } from "./calling/service"
import { createCompaniesService } from "./companies/service"
import { createCustomObjectsService } from "./custom-objects/service"
import { createCustomerSuccessService } from "./customer-success/service"
import { createDashboardsService } from "./dashboards/service"
import { createDealsService } from "./deals/service"
import { createEmailService } from "./email/service"
import { createFilesService } from "./files/service"
import { createMemoryFilesStore, createMemoryFileStorage } from "./files/testing"
import { createFormsService } from "./forms/service"
import { createImportExportService } from "./import-export/service"
import { createGenericWebhookIntegrationProvider } from "./integrations/generic-webhook-provider"
import { createIntegrationsService } from "./integrations/service"
import { signIntegrationWebhookBody } from "./integrations/webhook-signature"
import { createInvoicesService } from "./invoices/service"
import { createKnowledgeBaseService } from "./knowledge-base/service"
import { createLeadsService } from "./leads/service"
import { createPeopleService } from "./people/service"
import { createPipelinesService } from "./pipelines/service"
import { createPortalService } from "./portal/service"
import { createProductsService } from "./products/service"
import { createQuotesService } from "./quotes/service"
import { createReportsService } from "./reports/service"
import { createComplianceService } from "./settings/compliance-service"
import { createWorkspaceSettingsService } from "./settings/service"
import { createWorkspaceTeamService } from "./settings/teams-service"
import { createSupportTicketService } from "./support/service"
import { createTasksService } from "./tasks/service"
import { createUnifiedInboxService } from "./unified-inbox/service"
import { createWhatsAppService } from "./whatsapp/service"

/**
 * The permanent proof behind the two lists an admin picks from: what a
 * workflow can start on and what a webhook can subscribe to. Every service is
 * driven for real over the in-memory table below, and every offered name has to
 * come out of one of them.
 *
 * A name that fails here is either emitted by the service it belongs to, with a
 * step in the scenario of that service, or moved to `UnavailableEvents`. There
 * is no list of exceptions on purpose.
 */

/** In every secret the scenarios hand over. No event may contain it. */
const SECRET = "must-never-leave"

type Row = Record<string, unknown> & { id: string }

/** One table for everything, so what one service wrote another one finds. */
const rows = new Map<string, Row>()

function isInput(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  )
}

function put(workspaceId: unknown, input: Record<string, unknown>): Row {
  const row = {
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    workspaceId,
    ...input,
    id: `row_${rows.size + 1}`,
  }
  rows.set(row.id, row)
  return row
}

function change(row: Row | null, patch: Record<string, unknown>): Row | null {
  if (row === null) return null
  const next = { ...row, ...patch }
  rows.set(row.id, next)
  return next
}

/** The record a call is about: the last argument that names one, by id or by slug. */
function rowIn(args: unknown[]): Row | null {
  for (const arg of [...args].reverse()) {
    if (typeof arg !== "string") continue
    const row = rows.get(arg) ?? [...rows.values()].find((candidate) => candidate.slug === arg)
    if (row) return row
  }
  return null
}

function page(items: Row[]) {
  return Object.assign([...items], { data: items, items, pagination: { nextCursor: null } })
}

/** What a repository would do, told by the first word of the method. */
function answer(method: string, args: unknown[]): unknown {
  const row = rowIn(args)
  const input = Object.assign({}, ...args.filter(isInput)) as Record<string, unknown>
  if (/^(create|add|append|record)/.test(method)) return put(args[0], input)
  if (/^(find|get|load)/.test(method)) return row
  if (/^(update|change|complete|close|mark|attach|refresh|touch)/.test(method)) {
    return change(row, input)
  }
  if (/^(softDelete|delete|remove)/.test(method)) return change(row, { deletedAt: new Date() })
  if (/^list/.test(method)) return page([])
  throw new Error(`the in-memory table has no answer for ${method}(${JSON.stringify(args)})`)
}

/**
 * Any store or port of any service. `own` holds the answers that differ from
 * the plain table; a misspelt or renamed method there does not compile.
 */
function port<T extends object>(own: { [K in keyof NoInfer<T>]?: unknown } = {}): T {
  return new Proxy(own as T, {
    get(target, name, receiver) {
      if (name in target) return Reflect.get(target, name, receiver)
      // Not a promise, whoever awaits it.
      if (typeof name !== "string" || name === "then") return undefined
      return async (...args: unknown[]) => answer(name, args)
    },
  })
}

describe("event catalogue", () => {
  const bus = new EventBus()
  const captured = captureEvents(bus)
  const ctx = makeServiceContext({ session: makeSession({ role: "owner" }) })
  const common = { audit: async () => undefined, events: bus }
  const lineItems = [{ description: "Design work", quantity: 2, unitAmountCents: 5000 }]

  const failures: string[] = []
  /** The AI services answer a failure politely and only log it. Here it has to be seen. */
  const logFailure = (entry: unknown) => void failures.push(`logged: ${JSON.stringify(entry)}`)

  const scenarios: Record<string, () => Promise<void>> = {
    async people() {
      const service = createPeopleService({ ...common, store: port() })
      const { id } = await service.create(ctx, { firstName: "Ada" })
      await service.update(ctx, id, { title: "CTO" })
      await service.softDelete(ctx, id)
    },
    async companies() {
      const service = createCompaniesService({ ...common, store: port() })
      const { id } = await service.create(ctx, { name: "Acme" })
      await service.update(ctx, id, { industry: "Software" })
      await service.softDelete(ctx, id)
    },
    async leads() {
      const service = createLeadsService({ ...common, store: port() })
      const { id } = await service.create(ctx, { firstName: "Grace" })
      await service.update(ctx, id, { score: 42 })
      await service.qualify(ctx, id)
      await service.convert(ctx, id, { personId: "person_1", dealId: "deal_1" })
      await service.softDelete(ctx, id)
    },
    async deals() {
      const service = createDealsService({ ...common, store: port() })
      const won = await service.create(ctx, { name: "Renewal" })
      const lost = await service.create(ctx, { name: "Upsell" })
      await service.update(ctx, won.id, { amount: 60000 })
      await service.changeStage(ctx, won.id, { stage: "proposal" })
      await service.markWon(ctx, won.id, { closeReason: "Signed" })
      await service.markLost(ctx, lost.id, { closeReason: "Budget" })
      await service.softDelete(ctx, lost.id)
    },
    async pipelines() {
      const service = createPipelinesService({
        ...common,
        store: port({
          create: async (workspaceId: string, input: { stages?: Record<string, unknown>[] }) => ({
            pipeline: put(workspaceId, input),
            stages: (input.stages ?? []).map((stage) => put(workspaceId, stage)),
          }),
          findWithStages: async (_workspaceId: string, id: string) => ({
            pipeline: rows.get(id),
            stages: [...rows.values()].filter((row) => "probability" in row && "isWon" in row),
          }),
          reorderStages: async (_workspaceId: string, _id: string, order: string[]) =>
            order.map((id) => rows.get(id)),
        }),
      })
      const { pipeline, stages } = await service.create(ctx, {
        name: "Sales",
        stages: [
          { name: "Open", probability: 10 },
          { name: "Won", probability: 100, isWon: true },
        ],
      })
      await service.update(ctx, pipeline.id, { description: "Q3" })
      const order = stages.map((stage) => stage.id).reverse()
      await service.reorderStages(ctx, pipeline.id, { order })
    },
    async products() {
      const service = createProductsService({ ...common, store: port() })
      const { id } = await service.create(ctx, { sku: "SKU-1", name: "Widget" })
      await service.update(ctx, id, { name: "Super widget" })
      await service.softDelete(ctx, id)
    },
    async activities() {
      const service = createActivitiesService({ ...common, store: port() })
      const { id } = await service.create(ctx, { title: "Call" })
      await service.update(ctx, id, { title: "Met" })
      await service.complete(ctx, id)
      await service.softDelete(ctx, id)
    },
    async tasks() {
      const service = createTasksService({ ...common, store: port() })
      const { id } = await service.create(ctx, { title: "Call back" })
      await service.update(ctx, id, { priority: "urgent" })
      await service.complete(ctx, id)
      await service.softDelete(ctx, id)
    },
    async calendar() {
      const service = createCalendarService({ ...common, store: port() })
      const { id } = await service.create(ctx, {
        title: "Kickoff",
        startAt: "2026-06-15T02:30:00.000Z",
        endAt: "2026-06-15T03:30:00.000Z",
      })
      await service.update(ctx, id, { location: "Room 4" })
      await service.softDelete(ctx, id)
    },
    async forms() {
      const service = createFormsService({
        ...common,
        store: port({
          findPublishedById: async (id: string) => ({ form: rows.get(id), fields: [] }),
          findPublicByToken: async (id: string) => ({ form: rows.get(id), fields: [] }),
        }),
      })
      const { id } = await service.create(ctx, { name: "Contact us" })
      await service.update(ctx, id, { description: "Hello", status: "published" })
      await service.submit(id, { values: {} })
    },
    async files() {
      const storage = createMemoryFileStorage()
      const service = createFilesService({ ...common, store: createMemoryFilesStore(), storage })
      const content = new TextEncoder().encode("%PDF-1.7")
      const { id, upload } = await service.startUpload(ctx, {
        fileName: "offer.pdf",
        sizeBytes: content.length,
      })
      storage.receive(upload, content)
      await service.confirmUpload(ctx, id)
      await service.softDelete(ctx, id)
    },
    async quotes() {
      const service = createQuotesService({
        ...common,
        store: port({
          findWithLineItems: async (_workspaceId: string, id: string) => ({
            quote: rows.get(id),
            lineItems,
          }),
        }),
      })
      const accepted = (await service.create(ctx, { number: "Q-1", lineItems })).quote.id
      const rejected = (await service.create(ctx, { number: "Q-2", lineItems })).quote.id
      await service.update(ctx, accepted, { notes: "revised" })
      await service.send(ctx, accepted)
      await service.accept(ctx, accepted)
      await service.send(ctx, rejected)
      await service.reject(ctx, rejected)
    },
    async invoices() {
      const service = createInvoicesService({
        ...common,
        store: port({
          create: async (workspaceId: string, input: Record<string, unknown>) =>
            put(workspaceId, { ...input, status: "draft" }),
          findWithDetails: async (_workspaceId: string, id: string) => ({
            invoice: rows.get(id),
            lineItems,
            payments: [...rows.values()].filter((row) => "amountCents" in row),
          }),
        }),
      })
      const { invoice } = await service.create(ctx, {
        number: "INV-1",
        lineItems,
      })
      await service.update(ctx, invoice.id, { notes: "Net 30" })
      await service.send(ctx, invoice.id)
      await service.recordPayment(ctx, invoice.id, { amountCents: 10000 })
    },
    async reports() {
      const service = createReportsService({
        ...common,
        store: port({ execute: async () => ({ columns: [], rows: [] }) }),
      })
      const { id } = await service.create(ctx, {
        name: "Deals by stage",
        objectType: "deal",
        groupBy: "stage",
        aggregations: [{ fn: "count" }],
      })
      await service.update(ctx, id, { name: "Won" })
      await service.run(ctx, id)
    },
    async dashboards() {
      const service = createDashboardsService({
        ...common,
        store: port({
          create: async (workspaceId: string, input: Record<string, unknown>) => ({
            dashboard: put(workspaceId, input),
            widgets: [],
          }),
          findWithWidgets: async (_workspaceId: string, id: string) => ({
            dashboard: rows.get(id),
            widgets: [],
          }),
        }),
      })
      const { dashboard } = await service.create(ctx, { name: "Sales" })
      await service.update(ctx, dashboard.id, { description: "Weekly" })
    },
    async "import and export"() {
      const service = createImportExportService({ ...common, store: port() })
      const { id } = await service.createImport(ctx, { objectType: "person" })
      await service.completeImport(ctx, id, { succeededRows: 8, failedRows: 2 })
      await service.createExport(ctx, { objectType: "person" })
    },
    async support() {
      const service = createSupportTicketService({ ...common, store: port() })
      const { id } = await service.create(ctx, { subject: "Help", requesterId: "person_1" })
      await service.update(ctx, id, { assigneeId: "user_2", priority: "high" })
      await service.addComment(ctx, id, { body: "On it" })
      await service.addComment(ctx, id, { body: `${SECRET}: they are behind`, isInternal: true })
      await service.transition(ctx, id, { status: "open" })
      await service.transition(ctx, id, { status: "resolved" })
      await service.transition(ctx, id, { status: "closed" })
      await service.softDelete(ctx, id)
    },
    async "custom objects"() {
      const service = createCustomObjectsService({
        ...common,
        store: port({
          listFields: async () => [...rows.values()].filter((row) => "fieldType" in row),
        }),
      })
      await service.createObject(ctx, {
        slug: "deal-room",
        name: "Deal room",
        pluralName: "Deal rooms",
      })
      const field = await service.createField(ctx, "deal-room", {
        key: "title",
        label: "Title",
        fieldType: "text",
        required: true,
        displayOrder: 0,
      })
      await service.updateField(ctx, "deal-room", field.id, { label: "Name" })
      const record = await service.createRecord(ctx, "deal-room", { values: { title: "Acme" } })
      await service.updateRecord(ctx, "deal-room", record.id, { values: { title: "Acme II" } })
      await service.deleteRecord(ctx, "deal-room", record.id)
      await service.updateObject(ctx, "deal-room", { name: "Room" })
      await service.deleteField(ctx, "deal-room", field.id)
      await service.deleteObject(ctx, "deal-room")
    },
    async "knowledge base"() {
      const service = createKnowledgeBaseService({
        ...common,
        categories: port(),
        articles: port({
          setStatus: async (_w: string, id: string, status: string) =>
            change(rowIn([id]), { status }),
        }),
      })
      const { id } = await service.createArticle(ctx, { title: "Start", slug: "start", body: "Hi" })
      await service.updateArticle(ctx, id, { title: "Begin" })
      await service.publishArticle(ctx, id)
      await service.archiveArticle(ctx, id)
      await service.softDeleteArticle(ctx, id)
    },
    async "customer success"() {
      const service = createCustomerSuccessService({
        ...common,
        tasks: port(),
        store: port({ computeHealthFactors: async () => ({ score: 80, factors: [] }) }),
      })
      const { id } = await service.createAccount(ctx, { companyId: "company_1" })
      await service.recomputeHealthScore(ctx, id)
    },
    async "booking links"() {
      const wholeDay = Array.from({ length: 7 }, (_, dayOfWeek) => ({
        dayOfWeek,
        startMinute: 0,
        endMinute: 1440,
      }))
      const withRules = async (key: string) => ({ bookingLink: rowIn([key]), rules: wholeDay })
      const service = createBookingLinksService({
        ...common,
        calendar: port(),
        store: port({
          findActiveBySlug: withRules,
          findActiveMembers: async (_workspaceId: string, userIds: string[]) => new Set(userIds),
          findWithRules: async (_workspaceId: string, id: string) => withRules(id),
          getWorkspaceTimezone: async () => "UTC",
          replaceRules: async () => wholeDay,
          createBooking: async (
            workspaceId: string,
            bookingLinkId: string,
            input: Record<string, unknown>,
          ) => put(workspaceId, { ...input, bookingLinkId, status: "confirmed" }),
          cancelBooking: async (_workspaceId: string, id: string) =>
            change(rowIn([id]), { status: "cancelled" }),
        }),
      })
      const link = await service.create(ctx, {
        ownerId: ctx.actorId,
        slug: "ada-30min",
        title: "30 minute chat",
        durationMinutes: 30,
        minNoticeMinutes: 0,
        rules: wholeDay,
      })
      const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
      const booking = await service.submitBooking("ada-30min", {
        startAt: `${tomorrow}T09:00:00.000Z`,
        inviteeName: "Grace Hopper",
        inviteeEmail: "grace@example.com",
        inviteeTimezone: "UTC",
      })
      await service.cancelBooking(ctx, link.id, String(booking.id), { reason: "ill" })
    },
    async "unified inbox"() {
      const ref = { channel: "email", sourceId: "7d3f2f52-6c52-4a53-9d0c-0b1f2f2f2f2f" }
      const overlay: Record<string, unknown> = {}
      const service = createUnifiedInboxService({
        ...common,
        store: port({
          findItem: async () => ({
            id: `email:${ref.sourceId}`,
            ...ref,
            title: "Q3 budget",
            lastMessageAt: new Date("2026-01-01T00:00:00Z"),
            ...overlay,
          }),
          setState: async (_w: string, _c: string, _s: string, patch: Record<string, unknown>) => {
            Object.assign(overlay, patch)
          },
        }),
      })
      await service.claim(ctx, ref)
      await service.unassign(ctx, ref)
      await service.markRead(ctx, ref)
      await service.archive(ctx, ref)
    },
    async settings() {
      const member = put(ctx.workspaceId, { userId: "user_2", role: "member", active: true })
      change(rowIn([member.id]), { membershipId: member.id })
      const setActive = (id: string, active: boolean) => change(rowIn([id]), { active })
      const service = createWorkspaceSettingsService({
        ...common,
        tokens: { generate: () => `${SECRET} invite`, hash: () => `${SECRET} hash` },
        inviteMail: { delivers: true, send: async () => {} },
        store: port({
          getWorkspace: async () => ({ id: ctx.workspaceId, name: "Before" }),
          updateWorkspace: async () => ({ id: ctx.workspaceId, name: "After" }),
          countActiveOwners: async () => 2,
          findActiveMemberByUser: async () => null,
          isActiveMemberEmail: async () => false,
          findPendingInviteByEmail: async () => null,
          updateMemberRole: async (_w: string, id: string, role: string) => ({
            member: change(rowIn([id]), { role }),
            revokedInvites: [],
          }),
          deactivateMember: async (_w: string, id: string) => ({
            member: setActive(id, false),
            revokedApiKeys: 0,
            revokedInvites: [],
          }),
          reactivateMember: async (_w: string, id: string) => setActive(id, true),
          revokeInvite: async (_w: string, id: string) =>
            change(rowIn([id]), { revokedAt: new Date().toISOString() }),
        }),
      })
      await service.updateWorkspace(ctx, { name: "After" })
      await service.changeMemberRole(ctx, member.id, { role: "viewer" })
      await service.setMemberActive(ctx, member.id, false)
      await service.setMemberActive(ctx, member.id, true)
      const { invite } = await service.invite(ctx, { email: "new@example.com", role: "member" })
      await service.revokeInvite(ctx, invite.id)
    },
    async teams() {
      const service = createWorkspaceTeamService({
        ...common,
        store: port({
          membershipExists: async () => true,
          addMember: async (workspaceId: string, teamId: string, membershipId: string) =>
            put(workspaceId, { teamId, membershipId }),
          removeMember: async () => true,
        }),
      })
      const { id } = await service.create(ctx, { name: "Field sales" })
      const membershipId = "55555555-5555-4555-8555-555555555555"
      await service.update(ctx, id, { name: "Field sales EMEA" })
      await service.addMember(ctx, id, { membershipId })
      await service.removeMember(ctx, id, membershipId)
      await service.softDelete(ctx, id)
    },
    async "privacy requests"() {
      const service = createComplianceService({
        ...common,
        auditLog: port(),
        requests: port(),
        subjects: port({ load: async () => ({ firstName: SECRET }), softDelete: async () => true }),
      })
      await service.createDataRequest(ctx, {
        kind: "deletion",
        subjectId: "77777777-7777-4777-8777-777777777777",
      })
    },
    async portal() {
      const identity = {
        id: "identity_1",
        workspaceId: ctx.workspaceId,
        personId: "person_1",
        email: "ada@example.com",
        displayName: "Ada",
      }
      const session = {
        id: "session_1",
        workspaceId: ctx.workspaceId,
        portalIdentityId: identity.id,
        expiresAt: new Date(Date.now() + 60_000),
      }
      const service = createPortalService({
        ...common,
        billing: port(),
        tokens: { generate: () => `${SECRET} portal`, hash: () => `${SECRET} portal hash` },
        deliverMagicLink: async () => undefined,
        identities: port({
          findActiveByEmail: async () => [identity],
          findActiveById: async () => identity,
          listActiveGrants: async () => [{ scopeType: "person", scopeId: "person_1" }],
        }),
        sessions: port({
          createMagicLink: async () => session,
          consumeMagicLink: async () => session,
          createSession: async () => session,
        }),
      })
      await service.requestMagicLink({ email: identity.email })
      await service.exchangeMagicLink({ token: `${SECRET} portal token of thirty characters` })
    },
    async calling() {
      const service = createCallingService({
        ...common,
        store: port(),
        connections: port(),
        credentials: port(),
        providers: { get: () => null, list: () => [] },
        recordings: port(),
      })
      const call = await service.logCall(ctx, {
        direction: "outbound",
        fromNumber: "+14155550100",
        toNumber: "+14155550199",
        status: "completed",
        recordingConsent: true,
      })
      await service.addRecording(ctx, call.id, { url: `https://calls.example.com/${SECRET}.mp3` })
    },
    async whatsapp() {
      const connection = { id: "conn_1", workspaceId: ctx.workspaceId, status: "connected" }
      const service = createWhatsAppService({
        ...common,
        templates: port(),
        connections: port({
          findById: async () => ({ ...connection, providerId: "whatsapp", config: {} }),
          readSecret: async () => `${SECRET} whatsapp`,
        }),
        provider: port({ sendText: async () => ({ providerMessageId: "wamid.out.1" }) }),
        conversations: port({
          findOrCreate: async (workspaceId: string, input: Record<string, unknown>) => ({
            record: put(workspaceId, { ...input, lastInboundAt: new Date() }),
            created: true,
          }),
        }),
        messages: port({
          findByProviderMessageId: async () => null,
          recordInbound: async (workspaceId: string, input: Record<string, unknown>) => ({
            record: put(workspaceId, input),
            created: true,
          }),
        }),
      })
      const { message } = await service.ingestInboundMessage({
        workspaceId: ctx.workspaceId,
        connectionId: connection.id,
        from: "+14155552671",
        providerMessageId: "wamid.in.1",
        text: "hello",
        occurredAt: new Date(),
      })
      await service.sendMessage(ctx, String(message.conversationId), { kind: "text", body: "Hi" })
    },
    async email() {
      const detail = (message: Row | null) => ({ message, participants: [], attachments: [] })
      const service = createEmailService({
        ...common,
        threads: port(),
        messages: port({
          create: async (workspaceId: string, input: Record<string, unknown>) =>
            detail(put(workspaceId, input)),
          findWithDetail: async (_w: string, id: string) => detail(rowIn([id])),
          findByMessageId: async () => null,
        }),
        connections: port({
          findSendable: async () => ({
            id: "conn_1",
            providerId: "smtp",
            config: { fromAddress: "sales@example.com" },
          }),
        }),
        secrets: port({ readApiKey: async () => `${SECRET} email` }),
        transports: {
          get: () => ({
            id: "smtp",
            sendEmail: async () => ({ providerMessageId: "out_1" }),
          }),
        },
      })
      const { message } = await service.sendMessage(ctx, {
        subject: "Q3 budget",
        to: [{ address: "ada@example.com" }],
        bodyText: "Numbers attached.",
      })
      await service.updateThread(ctx, String(message.threadId), { personId: "person_1" })
      await service.receiveInboundEmail({
        workspaceId: ctx.workspaceId,
        connectionId: "conn_1",
        providerId: "smtp",
        messageId: "<in-1@example.com>",
        subject: "Q3 budget",
        from: { address: "ada@example.com" },
        to: [{ address: "sales@example.com" }],
        bodyText: "Here they are.",
      })
      for (const status of ["bounced", "complained"] as const) {
        await service.recordDelivery({
          workspaceId: ctx.workspaceId,
          connectionId: "conn_1",
          emailMessageId: message.id,
          status,
          reason: `the mail server says: ${status}`,
          permanent: true,
        })
      }
    },
    async integrations() {
      const generic = createGenericWebhookIntegrationProvider()
      let reachable = true
      const provider = {
        ...generic,
        healthCheck: async () => {
          if (!reachable) throw new Error("connection refused")
          return { status: "connected" as const }
        },
      }
      const apiKey = `${SECRET}-api-key-0123456789`
      const webhookSecret = `${SECRET}-webhook-0123456789`
      const service = createIntegrationsService({
        ...common,
        providers: { get: () => provider, list: () => [provider] },
        credentials: port({
          put: async (workspaceId: string, input: { connectionId: string; kind: string }) =>
            put(workspaceId, { connectionId: input.connectionId, kind: input.kind }),
          readSecret: async (_w: string, _id: string, kind: string) =>
            kind === "webhook_secret" ? webhookSecret : apiKey,
        }),
        webhooks: port({ find: async () => null }),
        store: port({ findForWebhook: async (id: string) => rowIn([id]) }),
      })
      const { connection } = await service.connect(ctx, {
        providerId: provider.id,
        displayName: "Ops automation",
        config: { allowedEventTypes: [] },
        apiKey,
        webhookSecret,
      })
      const rawBody = JSON.stringify({ id: "evt_1", type: "order.created" })
      const signature = signIntegrationWebhookBody({
        secret: webhookSecret,
        rawBody,
        algorithm: "sha256",
        prefix: "sha256=",
      })
      await service.ingestWebhook({
        connectionId: connection.id,
        headers: { "x-unsealed-crm-signature": signature },
        rawBody,
      })
      await service.rotateCredentials(ctx, connection.id, { apiKey: `${apiKey}-new` })
      await service.checkHealth(ctx, connection.id)
      reachable = false
      await service.checkHealth(ctx, connection.id)
      await service.disconnect(ctx, connection.id)
    },
    async automation() {
      let enabled = ""
      const service = createWorkflowAutomationService({
        ...common,
        queue: { enqueueWorkflowRun: async () => undefined },
        resolveActorRole: async () => "owner",
        resolveRecordVisibility: async () => "workspace",
        executor: port({
          notify: async () => ({ notificationId: "notification_1" }),
          createTask: async () => {
            throw new Error("the assignee has left")
          },
        }),
        store: port({
          listEnabledByTrigger: async () => [...rows.values()].filter((row) => row.id === enabled),
          createRun: async (workspaceId: string, input: Record<string, unknown>) => ({
            run: put(workspaceId, input),
            created: true,
          }),
          claimRun: async (_w: string, id: string, at: Date) =>
            change(rows.get(id) ?? null, { status: "running", attempts: 1, startedAt: at }),
          claimRunStep: async (workspaceId: string, input: Record<string, unknown>) => ({
            step: put(workspaceId, input),
            claimed: true,
          }),
        }),
      })
      for (const action of [
        { type: "notify", title: "New person" },
        { type: "create_task", title: "Call {{firstName}}" },
      ]) {
        const workflow = await service.create(ctx, {
          name: "Welcome",
          triggerEvent: "person.created",
          actions: [action],
        })
        await service.setEnabled(ctx, workflow.id, true)
        enabled = workflow.id
        const { decisions } = await service.runNow(ctx, workflow.id, {
          entityType: "person",
          entityId: "person_1",
          sample: { firstName: "Ada" },
        })
        await service.executeRun(ctx.workspaceId, String(decisions[0]?.runId))
      }
    },
    async "ai assistant"() {
      const service = createAiAssistantService({
        ...common,
        store: port(),
        provider: createStubAiProvider({
          script: [
            { toolCalls: [{ id: "call_1", name: "crm_look", arguments: {} }] },
            { text: "Two deals are open." },
          ],
        }),
        tools: createAiToolRegistry([
          {
            name: "crm_look",
            description: "Look something up",
            parameters: { type: "object", properties: {} },
            access: "read",
            execute: async () => ({ summary: "two deals", result: { count: 2 } }),
          },
        ]),
        spend: createAiSpendGuard({ store: createFakeAiUsageStore(), defaultMonthlyTokenLimit: 0 }),
        logFailure,
      })
      await service.ask(ctx, { message: "How many deals are open?" })
    },
    async "ai governance"() {
      const service = createAiGovernanceService({
        ...common,
        logFailure,
        resolveActorRole: async () => "owner",
        applier: port({
          applyAiAction: async () => ({ recordId: "person_1" }),
          revertAiAction: async () => ({ recordId: "person_1" }),
        }),
        store: port({
          findApprovalByRequest: async () => null,
          recordDecision: async (workspaceId: string, input: Record<string, unknown>) => ({
            approval: put(workspaceId, input),
            created: true,
          }),
          claimRequestApply: async (_w: string, id: string) => ({
            request: change(rowIn([id]), { status: "applied" }),
            claimed: true,
          }),
          claimRequestRevert: async (_w: string, id: string) => ({
            request: change(rowIn([id]), { status: "reverted" }),
            claimed: true,
          }),
        }),
      })
      const person = { workspaceId: ctx.workspaceId, role: "owner" }
      const { request } = await service.requestAction(
        { ...person, actorId: "user_1", actorType: "agent", agentId: "agent_1" },
        {
          objectType: "person",
          recordId: "person_1",
          action: "update",
          before: { title: "CEO" },
          after: { title: "CTO" },
          rationale: "The signature says CTO.",
          model: "stub",
          runId: "run_1",
          agentId: "agent_1",
        },
      )
      await service.approve({ ...person, actorId: "user_2" }, request.id, {})
      await service.revert({ ...person, actorId: "user_2" }, request.id, {})
    },
  }

  beforeAll(async () => {
    for (const [name, drive] of Object.entries(scenarios)) {
      try {
        await drive()
      } catch (cause) {
        failures.push(`${name}: ${cause instanceof Error ? cause.stack : String(cause)}`)
      }
    }
  })

  const offered = [...new Set([...SUBSCRIBABLE_EVENT_NAMES, ...WORKFLOW_TRIGGER_EVENTS])].sort()
  const unavailable: readonly string[] = Object.values(UnavailableEvents)
  const happened = () => new Set(captured.events.map((event) => event.event))

  test("every service can be driven over the in-memory table", () => {
    expect(failures).toEqual([])
  })

  test("everything on offer happens", () => {
    const names = happened()
    expect(offered.filter((name) => !names.has(name))).toEqual([])
  })

  test("the builder describes each trigger as its events really are", () => {
    for (const event of WORKFLOW_TRIGGER_EVENTS) {
      const trigger = describeWorkflowTrigger(event)
      const sent = captured.events.filter((candidate) => candidate.event === event)
      expect([event, [...new Set(sent.map((one) => one.entityType))]]).toEqual([
        event,
        [trigger.entityType],
      ])
      expect([event, sent.some((one) => isInput(one.before) && isInput(one.after))]).toEqual([
        event,
        trigger.hasBefore,
      ])
      // A table gives a row all its columns, the in-memory one only what was
      // put in. What a service adds or unfolds itself has to be there.
      const carried = new Set(sent.flatMap((one) => Object.keys(toWorkflowConditionRecord(one))))
      const added = trigger.fields.filter(
        ({ name }) =>
          name.includes(".") ||
          (/^(booking|custom_record|email)\./.test(event) && event !== "email.thread_linked"),
      )
      expect([event, added.filter(({ name }) => !carried.has(name))]).toEqual([event, []])
    }
  })

  test("what cannot happen is neither offered nor emitted", () => {
    const names = happened()
    expect(unavailable.filter((name) => offered.includes(name) || names.has(name))).toEqual([])
  })

  test("every event says where it happened, to what, and what it looks like", () => {
    for (const event of captured.events) {
      expect(eventEnvelopeSchema.safeParse(event).success).toBe(true)
      const { entityType, entityId } = event
      expect([event.event, event.workspaceId]).toEqual([event.event, ctx.workspaceId])
      expect([event.event, typeof entityType, typeof entityId]).toEqual([
        event.event,
        "string",
        "string",
      ])
      expect([event.event, isInput(event.before) || isInput(event.after)]).toEqual([
        event.event,
        true,
      ])
    }
  })

  test("no key, token, link or internal note leaves with an event", () => {
    const leaking = captured.events.filter((event) => JSON.stringify(event).includes(SECRET))
    expect(leaking.map((event) => event.event)).toEqual([])
  })
})
