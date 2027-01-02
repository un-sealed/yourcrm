import { beforeEach, describe, expect, test } from "bun:test"
import { AutomationEvents, createEvent, CrmEvents } from "@unsealed-crm/events"
import type { DomainEvent } from "@unsealed-crm/events"
import {
  createStore,
  expectDenied,
  makeBaseRecord,
  makeServiceContext,
  nextId,
} from "@unsealed-crm/testing"
import type { BaseRecord, ServiceContext } from "@unsealed-crm/validation"
import { WORKFLOW_MAX_CASCADE_DEPTH } from "./schemas"
import { createWorkflowAutomationService, workflowRunCorrelationId } from "./service"
import type {
  WorkflowActionExecutorPort,
  WorkflowActionTarget,
  WorkflowAuditInput,
  WorkflowAutomationStore,
  WorkflowRecord,
  WorkflowRunJobRequest,
  WorkflowRunListQuery,
  WorkflowRunRecord,
  WorkflowRunStepRecord,
} from "./types"

/**
 * Hermetic engine tests. No Postgres, no Redis: the store fake reproduces
 * the two UNIQUE indexes from migration 0190 (one run per
 * (workflow, trigger event), one step per (run, index)), and the queue
 * fake records enqueues and can drive the run inline so a whole
 * event -> run -> action chain is observable in one test.
 *
 * The three properties the module exists for each get a named test:
 *   automation/idempotency        — redelivery performs the action once
 *   automation/permission-inheritance — a viewer's workflow cannot write
 *   automation/loop-protection    — a self-triggering workflow terminates
 */

const WS = "ws_auto_1"

type StoredWorkflow = BaseRecord & {
  name: string
  description: string | null
  triggerEvent: string
  triggerEntityType: string | null
  conditions: unknown
  actions: unknown
  status: string
  ownerId: string | null
  lastRunAt: string | null
}

function asWorkflow(row: StoredWorkflow): WorkflowRecord {
  return row as unknown as WorkflowRecord
}

/** Store fake with the migration's uniqueness guarantees, nothing more. */
function createFakeAutomationStore() {
  const workflows = createStore<StoredWorkflow>()
  const runs = new Map<string, WorkflowRunRecord>()
  const runByEvent = new Map<string, string>()
  const steps = new Map<string, WorkflowRunStepRecord>()
  const stepByIndex = new Map<string, string>()

  const store: WorkflowAutomationStore = {
    list: async (workspaceId, query) => {
      let rows = workflows.list(workspaceId)
      if (query.status) rows = rows.filter((r) => r.status === query.status)
      if (query.triggerEvent) rows = rows.filter((r) => r.triggerEvent === query.triggerEvent)
      if (query.query) {
        const needle = query.query.toLowerCase()
        rows = rows.filter((r) => r.name.toLowerCase().includes(needle))
      }
      const limit = query.limit ?? 25
      return {
        data: rows.slice(0, limit).map(asWorkflow),
        pagination: { nextCursor: null, limit },
      }
    },
    findById: async (workspaceId, id) => {
      const row = workflows.get(id, workspaceId)
      return row ? asWorkflow(row) : null
    },
    create: async (workspaceId, input, actorId) =>
      asWorkflow(
        workflows.insert({
          ...makeBaseRecord({ workspaceId }),
          name: String(input.name ?? ""),
          description: (input.description as string | null) ?? null,
          triggerEvent: String(input.triggerEvent ?? ""),
          triggerEntityType: (input.triggerEntityType as string | null) ?? null,
          conditions: input.conditions ?? null,
          actions: input.actions ?? [],
          status: (input.status as string | null) ?? "disabled",
          ownerId: (input.ownerId as string | null) ?? actorId ?? null,
          lastRunAt: null,
          ...(actorId === undefined ? {} : { createdBy: actorId, updatedBy: actorId }),
        }),
      ),
    update: async (workspaceId, id, input) => {
      const row = workflows.update(id, workspaceId, input as Partial<StoredWorkflow>)
      return row ? asWorkflow(row) : null
    },
    softDelete: async (workspaceId, id) => {
      workflows.remove(id, workspaceId)
    },
    restore: async (workspaceId, id) => {
      workflows.restore(id, workspaceId)
      workflows.update(id, workspaceId, { status: "disabled" })
    },
    listEnabledByTrigger: async (workspaceId, triggerEvent) =>
      workflows
        .list(workspaceId)
        .filter((r) => r.status === "enabled" && r.triggerEvent === triggerEvent)
        .map(asWorkflow),
    markWorkflowRan: async (workspaceId, id) => {
      workflows.update(id, workspaceId, { lastRunAt: new Date().toISOString() })
    },
    // Mirrors UNIQUE (workflow_id, trigger_event_id) + ON CONFLICT DO NOTHING.
    createRun: async (workspaceId, input) => {
      const key = `${String(input.workflowId)}:${String(input.triggerEventId)}`
      const existingId = runByEvent.get(key)
      if (existingId) {
        const existing = runs.get(existingId)
        if (existing) return { run: existing, created: false }
      }
      const run: WorkflowRunRecord = {
        ...(input as Record<string, unknown>),
        id: nextId("run"),
        workspaceId,
        workflowId: String(input.workflowId),
        status: String(input.status ?? "queued"),
        depth: Number(input.depth ?? 0),
        attempts: 0,
      }
      runs.set(run.id, run)
      runByEvent.set(key, run.id)
      return { run, created: true }
    },
    findRunById: async (workspaceId, id) => {
      const run = runs.get(id)
      return run && run.workspaceId === workspaceId ? run : null
    },
    listRuns: async (workspaceId: string, query: WorkflowRunListQuery) => {
      let rows = [...runs.values()].filter((r) => r.workspaceId === workspaceId)
      if (query.workflowId) rows = rows.filter((r) => r.workflowId === query.workflowId)
      if (query.status) rows = rows.filter((r) => r.status === query.status)
      const limit = query.limit ?? 25
      return { data: rows.slice(0, limit), pagination: { nextCursor: null, limit } }
    },
    // Both mirror a single conditional UPDATE.
    claimRun: async (workspaceId, id) => {
      const run = runs.get(id)
      if (!run || run.workspaceId !== workspaceId || run.status !== "queued") return null
      const next = { ...run, status: "running", attempts: run.attempts + 1 }
      runs.set(id, next)
      return next
    },
    updateRun: async (workspaceId, id, attempt, patch) => {
      const run = runs.get(id)
      if (!run || run.workspaceId !== workspaceId) return null
      if (run.status !== "running" || run.attempts !== attempt) return null
      const next = { ...run, ...patch, status: String(patch.status ?? run.status) }
      runs.set(id, next)
      return next
    },
    // Mirrors UNIQUE (run_id, step_index) + ON CONFLICT DO NOTHING.
    claimRunStep: async (workspaceId, input) => {
      const key = `${input.runId}:${input.stepIndex}`
      const existingId = stepByIndex.get(key)
      if (existingId) {
        const existing = steps.get(existingId)
        if (existing) return { step: existing, claimed: false }
      }
      const step: WorkflowRunStepRecord = {
        id: nextId("step"),
        workspaceId,
        runId: input.runId,
        stepIndex: input.stepIndex,
        actionType: input.actionType,
        status: "running",
      }
      steps.set(step.id, step)
      stepByIndex.set(key, step.id)
      return { step, claimed: true }
    },
    completeRunStep: async (_workspaceId, id, patch) => {
      const step = steps.get(id)
      if (!step) return null
      const next = { ...step, ...patch, status: String(patch.status ?? step.status) }
      steps.set(id, next)
      return next
    },
    listRunSteps: async (_workspaceId, runId) =>
      [...steps.values()]
        .filter((s) => s.runId === runId)
        .sort((a, b) => a.stepIndex - b.stepIndex),
  }

  return { store, workflows, runs, steps }
}

type ExecutorCalls = {
  createTask: { ctx: ServiceContext; title: string }[]
  updateRecordField: { ctx: ServiceContext; target: WorkflowActionTarget; field: string }[]
  addTag: { target: WorkflowActionTarget; tag: string }[]
  notify: { userId: string; title: string }[]
}

function createFakeExecutor(
  onUpdateField?: (ctx: ServiceContext, target: WorkflowActionTarget) => Promise<void>,
) {
  const calls: ExecutorCalls = { createTask: [], updateRecordField: [], addTag: [], notify: [] }
  const executor: WorkflowActionExecutorPort = {
    createTask: async (ctx, input) => {
      calls.createTask.push({ ctx, title: input.title })
      return { taskId: nextId("task") }
    },
    updateRecordField: async (ctx, target, field) => {
      calls.updateRecordField.push({ ctx, target, field })
      if (onUpdateField) await onUpdateField(ctx, target)
      return { recordId: target.entityId }
    },
    addTag: async (_ctx, target, tag) => {
      calls.addTag.push({ target, tag })
      return { tagId: nextId("tag") }
    },
    notify: async (_ctx, input) => {
      calls.notify.push({ userId: input.userId, title: input.title })
      return { notificationId: nextId("notif") }
    },
  }
  return { executor, calls }
}

/** Queue double: records enqueues and can drive the run inline. */
function createFakeQueue(run?: (request: WorkflowRunJobRequest) => Promise<void>) {
  const enqueued: WorkflowRunJobRequest[] = []
  return {
    enqueued,
    queue: {
      enqueueWorkflowRun: async (request: WorkflowRunJobRequest) => {
        enqueued.push(request)
        if (run) await run(request)
      },
    },
  }
}

type Harness = ReturnType<typeof makeHarness>

function makeHarness(
  options: {
    roles?: Record<string, string>
    driveInline?: boolean
    notificationsOff?: boolean
    recordVisibility?: "own" | "workspace"
    onUpdateField?: (ctx: ServiceContext, target: WorkflowActionTarget) => Promise<void>
  } = {},
) {
  const fake = createFakeAutomationStore()
  const { executor, calls } = createFakeExecutor(options.onUpdateField)
  if (options.notificationsOff) executor.notify = async () => ({ notificationId: null })
  const audits: WorkflowAuditInput[] = []
  const emitted: { event: string; after?: unknown }[] = []
  const roles = options.roles ?? {}

  // The inline queue calls back into the service that owns it, so the
  // executor is bound after construction rather than captured before it.
  let executeRun = async (_workspaceId: string, _runId: string): Promise<unknown> => {
    throw new Error("queue drained before the service was built")
  }
  const { enqueued, queue } = createFakeQueue(
    options.driveInline
      ? async (request) => {
          await executeRun(request.workspaceId, request.runId)
        }
      : undefined,
  )

  const service = createWorkflowAutomationService({
    store: fake.store,
    audit: async (input) => {
      audits.push(input)
    },
    events: {
      emit: async (event) => {
        emitted.push({ event: event.event, after: event.after })
      },
    },
    queue,
    executor,
    resolveActorRole: async (_workspaceId, actorId) => roles[actorId] ?? null,
    resolveRecordVisibility: async () => options.recordVisibility ?? "workspace",
  })
  executeRun = service.executeRun

  return { ...fake, service, calls, audits, emitted, enqueued, roles }
}

function seedWorkflow(h: Harness, overrides: Partial<StoredWorkflow> = {}): WorkflowRecord {
  return asWorkflow(
    h.workflows.insert({
      ...makeBaseRecord({ workspaceId: WS }),
      name: "Welcome flow",
      description: null,
      triggerEvent: CrmEvents.PersonCreated,
      triggerEntityType: null,
      conditions: null,
      actions: [{ type: "create_task", title: "Call {{firstName}}" }],
      status: "enabled",
      ownerId: "owner_admin",
      lastRunAt: null,
      ...overrides,
    }),
  )
}

function personCreated(overrides: Partial<DomainEvent> = {}): DomainEvent {
  return {
    ...createEvent({
      event: CrmEvents.PersonCreated,
      workspaceId: WS,
      actorId: "user_1",
      entityType: "person",
      entityId: "person_1",
      after: { firstName: "Ada", status: "active" },
    }),
    ...overrides,
  }
}

const ADMIN_ROLES = { owner_admin: "admin", viewer_owner: "viewer", member_owner: "member" }

/* ------------------------------- authoring ------------------------------- */

describe("automation/authoring", () => {
  let h: Harness

  beforeEach(() => {
    h = makeHarness({ roles: ADMIN_ROLES })
  })

  test("a workflow is created disabled and audited", async () => {
    const ctx = makeServiceContext({ workspaceId: WS, actorId: "author_1", role: "member" })
    const workflow = await h.service.create(ctx, {
      name: "Welcome flow",
      triggerEvent: CrmEvents.PersonCreated,
      actions: [{ type: "create_task", title: "Call {{firstName}}" }],
    })
    expect(workflow.status).toBe("disabled")
    expect(workflow.ownerId).toBe("author_1")
    expect(h.audits.at(-1)?.action).toBe("create")
  })

  test("an unknown trigger event is rejected (constants, never literals)", async () => {
    const ctx = makeServiceContext({ workspaceId: WS, actorId: "author_1", role: "member" })
    await expect(
      h.service.create(ctx, {
        name: "Nope",
        triggerEvent: "person.exploded",
        actions: [{ type: "create_task", title: "x" }],
      }),
    ).rejects.toThrow()
  })

  test("engine events are not triggerable, so a workflow cannot listen to itself", async () => {
    const ctx = makeServiceContext({ workspaceId: WS, actorId: "author_1", role: "member" })
    await expect(
      h.service.create(ctx, {
        name: "Recursive",
        triggerEvent: AutomationEvents.Completed,
        actions: [{ type: "create_task", title: "x" }],
      }),
    ).rejects.toThrow()
  })

  test("a viewer cannot author a workflow", async () => {
    const ctx = makeServiceContext({ workspaceId: WS, actorId: "viewer_1", role: "viewer" })
    await expectDenied(() =>
      h.service.create(ctx, {
        name: "Welcome flow",
        triggerEvent: CrmEvents.PersonCreated,
        actions: [{ type: "create_task", title: "x" }],
      }),
    )
  })

  test("enabling needs automation admin; disabling only needs update", async () => {
    const workflow = seedWorkflow(h, { status: "disabled" })
    const member = makeServiceContext({ workspaceId: WS, actorId: "member_1", role: "member" })
    await expectDenied(() => h.service.setEnabled(member, workflow.id, true))

    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    const enabled = await h.service.setEnabled(admin, workflow.id, true)
    expect(enabled.status).toBe("enabled")

    // Stopping a runaway automation must never be harder than starting it.
    const disabled = await h.service.setEnabled(member, workflow.id, false)
    expect(disabled.status).toBe("disabled")
  })

  test("assigning the workflow to somebody else needs admin (it runs as them)", async () => {
    const member = makeServiceContext({ workspaceId: WS, actorId: "member_1", role: "member" })
    await expectDenied(() =>
      h.service.create(member, {
        name: "Sneaky",
        triggerEvent: CrmEvents.PersonCreated,
        ownerId: "owner_admin",
        actions: [{ type: "create_task", title: "x" }],
      }),
    )
  })

  test("a member cannot change what a workflow does that runs as somebody else", async () => {
    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    const member = makeServiceContext({ workspaceId: WS, actorId: "member_1", role: "member" })
    const workflow = await h.service.create(admin, {
      name: "Runs as the admin",
      triggerEvent: CrmEvents.PersonCreated,
      actions: [{ type: "notify", title: "New person" }],
    })
    const toMe = [{ type: "notify", userId: "member_1", title: "{{firstName}} {{notes}}" }]
    for (const patch of [
      { actions: toMe },
      { triggerEvent: CrmEvents.DealUpdated },
      { conditions: null },
      { triggerEntityType: null },
    ]) {
      await expectDenied(() => h.service.update(member, workflow.id, patch))
    }
    expect((await h.service.update(member, workflow.id, { name: "Better name" })).name).toBe(
      "Better name",
    )
    expect((await h.service.update(admin, workflow.id, { actions: toMe })).actions).toEqual(toMe)

    // Taking it over is fine: from then on it has the member's own access.
    const taken = await h.service.update(member, workflow.id, {
      ownerId: "member_1",
      actions: toMe,
    })
    expect(taken.ownerId).toBe("member_1")
    // Without an owner it runs as whoever made it, which is the admin again.
    await expectDenied(() => h.service.update(member, workflow.id, { ownerId: null }))
  })

  test("an unauthenticated caller cannot list workflows or runs", async () => {
    const stranger = makeServiceContext({ workspaceId: WS, actorId: "", role: "viewer" })
    await expectDenied(() => h.service.list(stranger, {}))
    await expectDenied(() => h.service.listRuns(stranger, {}))
  })

  test("disabled workflows never reach the engine", async () => {
    seedWorkflow(h, { status: "disabled" })
    const result = await h.service.dispatch(personCreated())
    expect(result.matched).toBe(0)
    expect(h.enqueued).toHaveLength(0)
  })
})

/* ------------------------------ dispatch/run ------------------------------ */

describe("automation/execution", () => {
  test("a matching event queues a run and the run performs the action", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h)
    const result = await h.service.dispatch(personCreated())

    expect(result.matched).toBe(1)
    expect(result.decisions[0]?.outcome).toBe("queued")
    expect(h.enqueued).toHaveLength(1)
    expect(h.calls.createTask).toHaveLength(1)
    // The template resolved against the triggering record.
    expect(h.calls.createTask[0]?.title).toBe("Call Ada")

    const run = h.runs.get(String(result.decisions[0]?.runId))
    expect(run?.status).toBe("succeeded")
    expect(h.emitted.map((e) => e.event)).toEqual([
      AutomationEvents.RunStarted,
      AutomationEvents.Completed,
    ])
  })

  test("conditions that do not match record a skipped run, not a failure", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h, {
      conditions: {
        type: "group",
        id: "g1",
        combinator: "and",
        children: [{ type: "condition", id: "c1", field: "status", operator: "eq", value: "vip" }],
      },
    })
    const result = await h.service.dispatch(personCreated())
    const run = h.runs.get(String(result.decisions[0]?.runId))
    expect(run?.status).toBe("skipped")
    expect(h.calls.createTask).toHaveLength(0)
  })

  test("a failing action fails the run, emits step_failed and stops later steps", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h, {
      actions: [
        // No triggering record is required for create_task, but update_field
        // needs one — this event carries none, so step 0 fails.
        { type: "update_field", field: "status", value: "hot" },
        { type: "create_task", title: "never runs" },
      ],
    })
    const result = await h.service.dispatch(
      personCreated({ entityType: undefined, entityId: undefined }),
    )
    const runId = String(result.decisions[0]?.runId)
    expect(h.runs.get(runId)?.status).toBe("failed")
    expect(h.calls.createTask).toHaveLength(0)
    expect(h.emitted.map((e) => e.event)).toContain(AutomationEvents.StepFailed)

    const steps = await h.store.listRunSteps(WS, runId)
    expect(steps).toHaveLength(1)
    expect(steps[0]?.status).toBe("failed")
  })

  test("actions run as the workflow owner, not as whoever caused the event", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h, { ownerId: "owner_admin" })
    await h.service.dispatch(personCreated({ actorId: "some_other_user" }))
    const ctx = h.calls.createTask[0]?.ctx
    expect(ctx?.actorId).toBe("owner_admin")
    expect(ctx?.role).toBe("admin")
  })

  test("a run whose owner left the workspace is refused, not downgraded", async () => {
    const h = makeHarness({ roles: {}, driveInline: true })
    seedWorkflow(h, { ownerId: "ghost" })
    const result = await h.service.dispatch(personCreated())
    const run = h.runs.get(String(result.decisions[0]?.runId))
    expect(run?.status).toBe("failed")
    expect(String(run?.error)).toContain("no longer a member")
    expect(h.calls.createTask).toHaveLength(0)
  })

  test("turning an automation off stops the runs that still wait for it", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const workflow = seedWorkflow(h)
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    const member = makeServiceContext({ workspaceId: WS, actorId: "member_1", role: "member" })
    await h.service.setEnabled(member, workflow.id, false)

    const outcome = await h.service.executeRun(WS, runId)
    expect(outcome).toEqual({
      runId,
      status: "skipped",
      executedSteps: 0,
      error: "Skipped, because this automation was turned off before the run could start.",
    })
    expect(h.calls.createTask).toHaveLength(0)
    expect(h.runs.get(runId)?.status).toBe("skipped")
  })

  test("a run of a deleted automation says so without an internal id", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const workflow = seedWorkflow(h)
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    await h.service.softDelete(admin, workflow.id)

    const outcome = await h.service.executeRun(WS, runId)
    expect(outcome).toMatchObject({
      status: "failed",
      error: "This automation was deleted before the run could start.",
    })
    expect(h.calls.createTask).toHaveLength(0)
  })

  test("a manual test run takes the production path", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    const workflow = seedWorkflow(h)
    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    const result = await h.service.runNow(admin, workflow.id, {
      entityType: "person",
      entityId: "person_9",
      sample: { firstName: "Grace" },
    })
    expect(result.decisions[0]?.outcome).toBe("queued")
    expect(h.calls.createTask[0]?.title).toBe("Call Grace")
  })

  test("a test run starts this workflow only, also before it is enabled", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    const tested = seedWorkflow(h, { name: "New idea", status: "disabled" })
    seedWorkflow(h, {
      name: "In use",
      actions: [{ type: "notify", userId: "colleague_1", title: "New: {{firstName}}" }],
    })
    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    const result = await h.service.runNow(admin, tested.id, { sample: { firstName: "Grace" } })
    expect(result.decisions.map((decision) => decision.workflowId)).toEqual([tested.id])
    expect(h.calls.createTask.map((task) => task.title)).toEqual(["Call Grace"])
    expect(h.calls.notify).toEqual([])
  })

  test("a filled-in title may be too long for a task, and is cut", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h, {
      actions: [
        { type: "create_task", title: "{{firstName}}" },
        { type: "notify", title: "{{firstName}}" },
      ],
    })
    await h.service.dispatch(personCreated({ after: { firstName: `${"a".repeat(254)}😀` } }))
    expect(h.calls.createTask[0]?.title).toBe("a".repeat(254))
    expect(h.calls.notify[0]?.title).toBe("a".repeat(254))
  })

  test("the run history says in words why a step could not work", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    const reasonOf = async (action: unknown) => {
      const workflow = seedWorkflow(h, { actions: [action] })
      const { decisions } = await h.service.dispatch(personCreated())
      const runId = decisions.find((decision) => decision.workflowId === workflow.id)?.runId
      return String(h.runs.get(String(runId))?.error)
    }
    expect(await reasonOf({ type: "create_task", title: "{{nickname}}" })).toBe(
      'The title "{{nickname}}" is empty for this record, because the fields in it have no value.',
    )
    expect(await reasonOf({ type: "create_task" })).toMatch(/^title: [^{[]+$/)

    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    const tagging = seedWorkflow(h, { actions: [{ type: "add_tag", tag: "vip" }] })
    const { decisions } = await h.service.runNow(admin, tagging.id, {})
    expect(h.runs.get(String(decisions[0]?.runId))?.error).toContain("A test run has no record.")
  })

  test("a database that is away while rights are looked up does not fail the run", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const service = createWorkflowAutomationService({
      store: h.store,
      audit: async () => {},
      events: { emit: async () => {} },
      queue: { enqueueWorkflowRun: async () => {} },
      executor: createFakeExecutor().executor,
      resolveActorRole: async () => {
        throw new Error("Failed query: select ... from memberships")
      },
      resolveRecordVisibility: async () => "workspace",
    })
    seedWorkflow(h)
    const runId = String((await service.dispatch(personCreated())).decisions[0]?.runId)
    await expect(service.executeRun(WS, runId)).rejects.toThrow("Failed query")
    // The reconciler looks for these, and the run starts again.
    expect(h.runs.get(runId)?.status).toBe("running")
  })

  test("a member cannot fire a manual run (automation admin only)", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const workflow = seedWorkflow(h)
    const member = makeServiceContext({ workspaceId: WS, actorId: "member_1", role: "member" })
    await expectDenied(() => h.service.runNow(member, workflow.id, {}))
  })

  test("a run that cannot be queued keeps waiting instead of being lost", async () => {
    // The worker's reconciler queues every run again that waits for too long,
    // so a queue that is away delays the automation and does not cancel it.
    const h = makeHarness({ roles: ADMIN_ROLES })
    const broken = createWorkflowAutomationService({
      store: h.store,
      audit: async () => {},
      events: { emit: async () => {} },
      queue: {
        enqueueWorkflowRun: async () => {
          throw new Error("redis is down")
        },
      },
      executor: createFakeExecutor().executor,
      resolveActorRole: async () => "admin",
      resolveRecordVisibility: async () => "workspace",
    })
    seedWorkflow(h)
    const result = await broken.dispatch(personCreated())
    expect(result.decisions[0]?.outcome).toBe("queue_failed")
    const run = h.runs.get(String(result.decisions[0]?.runId))
    expect(run?.status).toBe("queued")
    expect((await h.service.executeRun(WS, String(run?.id))).status).toBe("succeeded")
    expect(h.calls.createTask).toHaveLength(1)
  })

  test("a notification the recipient does not want is not a failed step", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, notificationsOff: true })
    seedWorkflow(h, { actions: [{ type: "notify", title: "New person" }] })
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    expect((await h.service.executeRun(WS, runId)).status).toBe("succeeded")
    expect([...h.steps.values()][0]?.result).toMatchObject({ notificationId: null })
  })

  test("run history exposes per-step results", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h, {
      actions: [
        { type: "create_task", title: "Call {{firstName}}" },
        { type: "notify", title: "New person {{firstName}}" },
      ],
    })
    const result = await h.service.dispatch(personCreated())
    const admin = makeServiceContext({ workspaceId: WS, actorId: "admin_1", role: "admin" })
    const detail = await h.service.getRun(admin, String(result.decisions[0]?.runId))
    expect(detail.run.status).toBe("succeeded")
    expect(detail.steps.map((s) => s.actionType)).toEqual(["create_task", "notify"])
    expect(detail.steps.every((s) => s.status === "succeeded")).toBe(true)
    // notify defaults to the workflow owner.
    expect(h.calls.notify[0]?.userId).toBe("owner_admin")
  })
})

describe("automation/run-history", () => {
  test("a run shows the record that set it off only to people who may open that record", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    seedWorkflow(h)
    const { decisions } = await h.service.dispatch(
      createEvent({
        event: CrmEvents.PersonCreated,
        workspaceId: WS,
        entityType: "person",
        entityId: "person_9",
        after: { id: "person_9", firstName: "Ada", notes: "private", ownerId: "colleague_1" },
      }),
    )
    const runId = String(decisions[0]?.runId)
    const reads = async (actorId: string, role: string, recordVisibility?: "own" | "workspace") => {
      const ctx = { ...makeServiceContext({ workspaceId: WS, actorId, role }), recordVisibility }
      const { run } = await h.service.getRun(ctx, runId)
      const { data } = await h.service.listRuns(ctx, {})
      const seen = [run, ...data].map((one) => JSON.stringify(one).includes("private"))
      expect(new Set(seen).size).toBe(1)
      expect(run.status).toBe("queued")
      return seen[0]
    }
    expect(await reads("member_1", "member", "own")).toBe(false)
    expect(await reads("viewer_1", "viewer")).toBe(false)
    expect(await reads("colleague_1", "member", "own")).toBe(true)
    expect(await reads("member_1", "member", "workspace")).toBe(true)
    expect(await reads("admin_1", "admin", "own")).toBe(true)
  })
})

/* ------------------------------ idempotency ------------------------------- */

describe("automation/idempotency", () => {
  test("processing the same event twice performs the action ONCE", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h)
    const event = personCreated()

    const first = await h.service.dispatch(event)
    const second = await h.service.dispatch(event)

    expect(first.decisions[0]?.outcome).toBe("queued")
    // Redelivery is recognised by (workflow, trigger event id) and never
    // reaches the queue, so the action cannot be applied twice.
    expect(second.decisions[0]?.outcome).toBe("duplicate")
    expect(second.decisions[0]?.runId).toBe(String(first.decisions[0]?.runId))
    expect(h.enqueued).toHaveLength(1)
    expect(h.calls.createTask).toHaveLength(1)
    expect(h.runs.size).toBe(1)
  })

  test("re-executing a finished run is a no-op", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h)
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)

    const again = await h.service.executeRun(WS, runId)
    expect(again.status).toBe("succeeded")
    expect(again.executedSteps).toBe(0)
    expect(h.calls.createTask).toHaveLength(1)
  })

  /** A run with two steps whose first worker died during or after step 1. */
  async function abandonedRun(stepStatus: "running" | "succeeded" | "failed") {
    const h = makeHarness({ roles: ADMIN_ROLES })
    seedWorkflow(h, {
      actions: [
        { type: "create_task", title: "Call {{firstName}}" },
        { type: "notify", title: "Notify" },
      ],
    })
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    await h.store.claimRun(WS, runId, new Date())
    const { step } = await h.store.claimRunStep(WS, {
      runId,
      stepIndex: 0,
      actionType: "create_task",
    })
    if (stepStatus !== "running") {
      await h.store.completeRunStep(WS, step.id, {
        status: stepStatus,
        ...(stepStatus === "failed" ? { error: "title is missing" } : {}),
      })
    }
    // What the reconciler does with a run nobody has worked on for a while.
    h.runs.set(runId, { ...h.runs.get(runId)!, status: "queued" })
    return { h, runId }
  }

  test("a run that is picked up again continues after the finished steps", async () => {
    const { h, runId } = await abandonedRun("succeeded")
    const outcome = await h.service.executeRun(WS, runId)
    expect(outcome).toMatchObject({ status: "succeeded", executedSteps: 2 })
    expect(h.calls.createTask).toHaveLength(0)
    expect(h.calls.notify).toHaveLength(1)
    // The start was announced by the worker that died.
    expect(h.emitted.map((event) => event.event)).not.toContain(AutomationEvents.RunStarted)
  })

  test("a step that never finished is reported as interrupted, not as done", async () => {
    const { h, runId } = await abandonedRun("running")
    const outcome = await h.service.executeRun(WS, runId)
    expect(outcome).toMatchObject({ status: "failed", executedSteps: 0 })
    expect(outcome.error).toContain("Step 1 was interrupted")
    expect(h.calls.createTask).toHaveLength(0)
    expect(h.calls.notify).toHaveLength(0)
    expect([...h.steps.values()].map((step) => step.status)).toEqual(["interrupted"])
    expect(h.emitted.find((e) => e.event === AutomationEvents.StepFailed)?.after).toMatchObject({
      interrupted: true,
      stepIndex: 0,
    })
  })

  test("a run that had already begun is finished, also when its automation was turned off", async () => {
    const { h, runId } = await abandonedRun("running")
    for (const workflow of h.workflows.list(WS)) {
      h.workflows.update(workflow.id, WS, { status: "disabled" })
    }
    const outcome = await h.service.executeRun(WS, runId)
    expect(outcome.status).toBe("failed")
    expect([...h.steps.values()].map((step) => step.status)).toEqual(["interrupted"])
  })

  test("a step that had failed ends the run with its own reason", async () => {
    const { h, runId } = await abandonedRun("failed")
    const outcome = await h.service.executeRun(WS, runId)
    expect(outcome).toMatchObject({ status: "failed", error: "title is missing" })
    expect(h.calls.notify).toHaveLength(0)
  })

  test("two workers with the same run perform it once", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    seedWorkflow(h)
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    const outcomes = await Promise.all([
      h.service.executeRun(WS, runId),
      h.service.executeRun(WS, runId),
    ])
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["running", "succeeded"])
    expect(h.calls.createTask).toHaveLength(1)
  })

  test("a worker that lost its run stops and leaves the result alone", async () => {
    let takeOver = () => {}
    const h = makeHarness({
      roles: ADMIN_ROLES,
      onUpdateField: async () => takeOver(),
    })
    seedWorkflow(h, {
      actions: [
        { type: "update_field", field: "status", value: "active" },
        { type: "notify", title: "Notify" },
      ],
    })
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    takeOver = () => {
      // It was silent for minutes, and another worker finished the run.
      h.runs.set(runId, { ...h.runs.get(runId)!, status: "failed", attempts: 2, error: "theirs" })
    }
    expect((await h.service.executeRun(WS, runId)).status).toBe("running")
    expect(h.calls.notify).toHaveLength(0)
    expect(h.runs.get(runId)).toMatchObject({ status: "failed", error: "theirs" })
  })

  test("two different events on the same workflow each get their own run", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h)
    await h.service.dispatch(personCreated())
    await h.service.dispatch(personCreated())
    expect(h.calls.createTask).toHaveLength(2)
    expect(h.runs.size).toBe(2)
  })
})

/* ------------------------- permission inheritance ------------------------- */

describe("automation/permission-inheritance", () => {
  test("a workflow owned by a VIEWER cannot do what that viewer cannot do by hand", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    // The owner authored this while a member and has since been demoted;
    // the definition is unchanged and still enabled.
    seedWorkflow(h, { ownerId: "viewer_owner" })

    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    const run = h.runs.get(runId)

    // The executor is never reached: the denial happens before the action.
    expect(h.calls.createTask).toHaveLength(0)
    expect(run?.status).toBe("failed")
    expect(String(run?.error)).toContain("Viewers cannot do this.")

    const steps = await h.store.listRunSteps(WS, runId)
    expect(steps[0]?.status).toBe("failed")
    const stepFailed = h.emitted.find((e) => e.event === AutomationEvents.StepFailed)
    expect((stepFailed?.after as { forbidden?: boolean } | undefined)?.forbidden).toBe(true)
  })

  test("the same definition owned by a member DOES perform the action", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h, { ownerId: "member_owner" })
    await h.service.dispatch(personCreated())
    expect(h.calls.createTask).toHaveLength(1)
    expect(h.calls.createTask[0]?.ctx.role).toBe("member")
  })

  test("a workflow does not show its owner a record they may not see", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true, recordVisibility: "own" })
    const action = { type: "notify", title: "New: {{firstName}}" }
    seedWorkflow(h, { ownerId: "member_owner", actions: [action] })
    const created = (firstName: string, ownerId: string) =>
      h.service.dispatch(personCreated({ after: { firstName, ownerId } }))

    const { decisions } = await created("Hidden", "colleague_1")
    expect(h.calls.notify).toEqual([])
    expect(h.runs.get(String(decisions[0]?.runId))).toMatchObject({ status: "skipped" })
    await created("Mine", "member_owner")
    expect(h.calls.notify.map((sent) => sent.title)).toEqual(["New: Mine"])

    // Admins see everything, and a form belongs to nobody in particular.
    seedWorkflow(h, { actions: [{ ...action, title: "Admin: {{firstName}}" }] })
    await created("Other", "colleague_1")
    const form = { event: "form.submitted", entityType: "form_submission" }
    seedWorkflow(h, { ownerId: "member_owner", triggerEvent: form.event, actions: [action] })
    await h.service.dispatch(personCreated({ ...form, after: { firstName: "Visitor" } }))
    expect(h.calls.notify.map((sent) => sent.title).slice(1)).toEqual([
      "Admin: Other",
      "New: Visitor",
    ])
  })

  test("the owner's LIVE role is used, so a demotion takes effect immediately", async () => {
    const h = makeHarness({ roles: { drifting: "member" }, driveInline: true })
    seedWorkflow(h, { ownerId: "drifting" })
    await h.service.dispatch(personCreated())
    expect(h.calls.createTask).toHaveLength(1)

    h.roles.drifting = "viewer"
    const second = await h.service.dispatch(personCreated())
    expect(h.runs.get(String(second.decisions[0]?.runId))?.status).toBe("failed")
    expect(h.calls.createTask).toHaveLength(1)
  })

  test("the action context carries the run correlation id for audit tracing", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES, driveInline: true })
    seedWorkflow(h)
    const result = await h.service.dispatch(personCreated())
    const runId = String(result.decisions[0]?.runId)
    expect(h.calls.createTask[0]?.ctx.correlationId).toBe(workflowRunCorrelationId(runId))
    const runAudit = h.audits.find((a) => a.action === "run")
    expect(runAudit?.source).toBe("automation")
  })
})

/* ----------------------------- loop protection ---------------------------- */

describe("automation/loop-protection", () => {
  test("a workflow that triggers ITSELF terminates instead of running forever", async () => {
    // The workflow listens to person.updated and updates a field on the
    // person — which emits person.updated again. Without a depth ceiling
    // this is an infinite cascade.
    // The cascade re-enters the same service, so the dispatcher is bound
    // after construction (same reason as the inline queue above).
    let dispatch = async (_event: DomainEvent): Promise<unknown> => {
      throw new Error("cascade fired before the service was built")
    }
    const h = makeHarness({
      roles: ADMIN_ROLES,
      driveInline: true,
      onUpdateField: async (ctx, target) => {
        await dispatch({
          ...createEvent({
            event: CrmEvents.PersonUpdated,
            workspaceId: WS,
            actorId: ctx.actorId,
            actorType: "automation",
            entityType: target.entityType,
            entityId: target.entityId,
            after: { status: "hot" },
          }),
          // The action ran with the run's correlation id, so the event it
          // produced carries the cascade chain forward.
          correlationId: ctx.correlationId,
        })
      },
    })
    dispatch = h.service.dispatch
    seedWorkflow(h, {
      triggerEvent: CrmEvents.PersonUpdated,
      actions: [{ type: "update_field", field: "status", value: "hot" }],
    })

    await h.service.dispatch(
      createEvent({
        event: CrmEvents.PersonUpdated,
        workspaceId: WS,
        actorId: "user_1",
        entityType: "person",
        entityId: "person_1",
        after: { status: "warm" },
      }),
    )

    // Generations 0..MAX execute, generation MAX+1 is refused.
    expect(h.calls.updateRecordField).toHaveLength(WORKFLOW_MAX_CASCADE_DEPTH + 1)
    const depths = [...h.runs.values()].map((r) => r.depth).sort((a, b) => a - b)
    expect(depths).toEqual(Array.from({ length: WORKFLOW_MAX_CASCADE_DEPTH + 2 }, (_value, i) => i))
    const deepest = [...h.runs.values()].find((r) => r.depth === WORKFLOW_MAX_CASCADE_DEPTH + 1)
    expect(deepest?.status).toBe("skipped")
    expect(String(deepest?.error)).toContain("started each other 5 times in a row")
  })

  test("a run recorded past the ceiling is refused at execution too", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const workflow = seedWorkflow(h)
    const { run } = await h.store.createRun(WS, {
      workflowId: workflow.id,
      triggerEventId: "evt_deep",
      triggerEvent: CrmEvents.PersonCreated,
      status: "queued",
      depth: WORKFLOW_MAX_CASCADE_DEPTH + 3,
      actorId: "owner_admin",
    })
    const outcome = await h.service.executeRun(WS, run.id)
    expect(outcome.status).toBe("skipped")
    expect(h.calls.createTask).toHaveLength(0)
  })

  test("depth comes from the parent run, not from the payload", async () => {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const workflow = seedWorkflow(h)
    const { run: parent } = await h.store.createRun(WS, {
      workflowId: workflow.id,
      triggerEventId: "evt_parent",
      triggerEvent: CrmEvents.PersonCreated,
      status: "succeeded",
      depth: 2,
    })
    const result = await h.service.dispatch(
      personCreated({ correlationId: workflowRunCorrelationId(parent.id) }),
    )
    expect(result.depth).toBe(3)
    expect(h.runs.get(String(result.decisions[0]?.runId))?.parentRunId).toBe(parent.id)
  })
})

describe("workflows that could never do their work", () => {
  const base = { name: "Flow", actions: [{ type: "notify", title: "News" }] }

  function setupPossibility() {
    const h = makeHarness({ roles: ADMIN_ROLES })
    const admin = makeServiceContext({ workspaceId: WS, actorId: "owner_admin", role: "admin" })
    /** What a product update does to a workflow somebody saved long ago. */
    const retire = (id: string, triggerEvent: string) => {
      h.workflows.update(id, WS, { triggerEvent })
    }
    return { service: h.service, admin, retire }
  }

  test("an action that does not fit the trigger is refused when saving", async () => {
    const { service, admin } = setupPossibility()
    const write = { type: "update_field", field: "status", value: "open" }
    await expect(
      service.create(admin, { ...base, triggerEvent: "ticket.created", actions: [write] }),
    ).rejects.toThrow('"Update a field on the record" does not work with the trigger')

    const workflow = await service.create(admin, { ...base, triggerEvent: "deal.won" })
    await service.update(admin, workflow.id, { actions: [write] })
    await expect(
      service.update(admin, workflow.id, { triggerEvent: "ticket.created" }),
    ).rejects.toThrow("Remove this action or choose another trigger")
  })

  test("a workflow with a retired trigger can be renamed, switched off and repaired, not switched on", async () => {
    const { service, admin, retire } = setupPossibility()
    const workflow = await service.create(admin, { ...base, triggerEvent: "deal.won" })
    await service.setEnabled(admin, workflow.id, true)
    retire(workflow.id, "person.merged")

    expect((await service.update(admin, workflow.id, { name: "Renamed" })).name).toBe("Renamed")
    expect((await service.setEnabled(admin, workflow.id, false)).status).toBe("disabled")
    await expect(service.setEnabled(admin, workflow.id, true)).rejects.toThrow(
      'The trigger "People merged" is not available. Choose another trigger first.',
    )
    await service.update(admin, workflow.id, { triggerEvent: "person.updated" })
    expect((await service.setEnabled(admin, workflow.id, true)).status).toBe("enabled")
  })
})
