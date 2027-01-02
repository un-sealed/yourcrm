import { describe, expect, test } from "bun:test"
import {
  ACTION_TYPE_OPTIONS,
  describeAction,
  describeActionProblem,
  describeWorkflow,
  emptyWorkflowAction,
  describeTrigger,
  formatRunTimestamp,
  RUN_STATUS_TONES,
  type Workflow,
  type WorkflowCatalogue,
} from "./types"
import {
  isWorkflowDraftValid,
  toWorkflowPatch,
  toWorkflowPayload,
  type WorkflowDraft,
} from "./workflow-editor"

const catalogue: WorkflowCatalogue = {
  triggers: [
    {
      event: "person.created",
      label: "Person created",
      domain: "person",
      entityType: "person",
      fields: [
        { name: "status", label: "Status", type: "text" },
        { name: "ownerId", label: "Owner", type: "user" },
      ],
      hasBefore: false,
      actions: ["create_task", "update_field", "add_tag", "notify"],
    },
    {
      event: "message.received",
      label: "WhatsApp message received",
      domain: "message",
      entityType: "whatsapp_message",
      fields: [{ name: "body", label: "Text", type: "text" }],
      hasBefore: false,
      actions: ["create_task", "notify"],
    },
  ],
  unavailableTriggers: [{ event: "person.merged", label: "People merged" }],
  actions: [{ type: "create_task", label: "Create a task" }],
  targets: [
    { objectType: "person", fields: ["status", "ownerId"] },
    { objectType: "deal", fields: ["amount"] },
  ],
  maxActions: 20,
  maxCascadeDepth: 5,
}

describe("automation/action-drafts", () => {
  test("every action type has a blank draft and an option", () => {
    for (const option of ACTION_TYPE_OPTIONS) {
      expect(emptyWorkflowAction(option.value).type).toBe(option.value)
    }
  })

  test("blank drafts report what is missing", () => {
    expect(describeActionProblem(emptyWorkflowAction("create_task"))).toContain("title")
    expect(describeActionProblem(emptyWorkflowAction("update_field"))).toContain("field")
    expect(describeActionProblem(emptyWorkflowAction("add_tag"))).toContain("tag")
    expect(describeActionProblem({ type: "add_tag", tag: "vip" })).toBeNull()
  })

  test("actions describe themselves for list rows", () => {
    expect(describeAction({ type: "create_task", title: "Call" })).toBe('Create task "Call"')
    expect(describeAction({ type: "update_field", field: "status", value: "hot" })).toBe(
      "Set status to hot",
    )
    expect(describeAction({ type: "notify", title: "Hi" })).toContain("the workflow owner")
    expect(describeAction({ type: "notify", title: "Hi", userId: "u1" })).toBe(
      'Notify a colleague: "Hi"',
    )
  })

  test("a field is called what the trigger calls it, and nobody reads an id", () => {
    const trigger = catalogue.triggers[0]
    const set = (field: string) =>
      describeAction({ type: "update_field", field, value: "0b9f" }, trigger)
    expect(set("status")).toBe("Set status to 0b9f")
    expect(set("ownerId")).toBe("Change owner")
  })
})

describe("automation/summaries", () => {
  test("a definition reads as when/then, with an overflow count", () => {
    expect(
      describeWorkflow(
        { triggerEvent: "person.created", actions: [{ type: "add_tag", tag: "new" }] },
        catalogue,
      ),
    ).toBe('When person created → Add tag "new"')
    expect(
      describeWorkflow(
        {
          triggerEvent: "person.created",
          actions: [
            { type: "add_tag", tag: "new" },
            { type: "create_task", title: "Call" },
          ],
        },
        catalogue,
      ),
    ).toContain("+1 more")
  })

  test("a trigger reads as words in every state", () => {
    const when = (triggerEvent: string, from?: WorkflowCatalogue) =>
      describeWorkflow({ triggerEvent, actions: [] }, from)
    expect(when("message.received", catalogue)).toBe("When WhatsApp message received")
    expect(when("person.merged", catalogue)).toBe("When people merged")
    expect(when("quote.sent")).toBe("When quote sent")
  })

  test("a trigger that is gone is marked, but not while the catalogue is missing", () => {
    expect(describeTrigger("person.created", catalogue)).toEqual({
      label: "Person created",
      available: true,
    })
    expect(describeTrigger("person.merged", catalogue)).toEqual({
      label: "People merged",
      available: false,
    })
    expect(describeTrigger("old.thing_done", catalogue)).toEqual({
      label: "Old thing done",
      available: false,
    })
    expect(describeTrigger("person.merged", null).available).toBe(true)
  })

  test("timestamps render an em dash when absent", () => {
    expect(formatRunTimestamp(null)).toBe("—")
    expect(formatRunTimestamp("2026-01-01T00:00:00Z")).not.toBe("—")
  })

  test("every status of a run and of its steps has a badge tone", () => {
    const statuses = ["queued", "running", "succeeded", "failed", "skipped", "interrupted"]
    for (const status of statuses) {
      expect(RUN_STATUS_TONES[status], status).toBeDefined()
    }
  })
})

describe("automation/draft-validation", () => {
  const valid: WorkflowDraft = {
    name: "Welcome",
    description: "",
    triggerEvent: "person.created",
    conditions: null,
    actions: [{ type: "create_task", title: "Call {{firstName}}" }],
  }

  test("a complete draft is valid", () => {
    expect(isWorkflowDraftValid(valid)).toBe(true)
  })

  test("a draft missing a name, trigger or action is not", () => {
    expect(isWorkflowDraftValid({ ...valid, name: "  " })).toBe(false)
    expect(isWorkflowDraftValid({ ...valid, triggerEvent: "" })).toBe(false)
    expect(isWorkflowDraftValid({ ...valid, actions: [] })).toBe(false)
    expect(isWorkflowDraftValid({ ...valid, actions: [{ type: "add_tag", tag: "" }] })).toBe(false)
  })

  test("the payload trims and nulls an empty description", () => {
    const payload = toWorkflowPayload({ ...valid, name: "  Welcome  ", description: "  " })
    expect(payload.name).toBe("Welcome")
    expect(payload.description).toBeNull()
  })

  const saved = {
    name: "Old one",
    description: null,
    triggerEvent: "person.merged",
    conditions: null,
    actions: [{ type: "add_tag", tag: "vip" }],
  } as Workflow
  const unchanged: WorkflowDraft = {
    name: saved.name,
    description: "",
    triggerEvent: saved.triggerEvent,
    conditions: saved.conditions,
    actions: [...saved.actions],
  }

  test("a change sends only what changed, so an old automation can be renamed", () => {
    expect(toWorkflowPatch({ ...unchanged, name: "New name" }, saved)).toEqual({
      name: "New name",
      description: null,
    })
    expect(toWorkflowPatch({ ...unchanged, triggerEvent: "person.created" }, saved)).toEqual({
      name: "Old one",
      description: null,
      triggerEvent: "person.created",
    })
    expect(isWorkflowDraftValid({ ...unchanged, name: "New name" }, catalogue, saved)).toBe(true)
  })

  test("an action has to fit the trigger once one of them changes", () => {
    const moved = { ...unchanged, triggerEvent: "message.received" }
    expect(isWorkflowDraftValid(moved, catalogue, saved)).toBe(false)
    const fixed: WorkflowDraft = { ...moved, actions: [{ type: "notify", title: "Hi" }] }
    expect(isWorkflowDraftValid(fixed, catalogue, saved)).toBe(true)
  })

  test("a condition without a value cannot be saved, because it would never match", () => {
    const conditions: WorkflowDraft["conditions"] = {
      type: "group",
      id: "g",
      combinator: "and",
      children: [{ type: "condition", id: "c", field: "status", operator: "eq", value: "" }],
    }
    expect(isWorkflowDraftValid({ ...valid, conditions }, catalogue)).toBe(false)
  })
})
