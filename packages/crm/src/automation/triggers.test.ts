import { describe, expect, test } from "bun:test"
import { UnavailableEvents } from "@unsealed-crm/events"
import { matchesWorkflowConditions, toWorkflowConditionRecord } from "./conditions"
import { WORKFLOW_TRIGGER_EVENTS, workflowCatalogueSchema } from "./schemas"
import {
  describeEventName,
  describeWorkflowCatalogue,
  describeWorkflowTrigger,
  explainImpossibleAction,
  explainWhyItCannotRun,
} from "./triggers"

const when = (field: string, operator: string, value?: unknown) => ({
  type: "group" as const,
  id: "root",
  combinator: "and" as const,
  children: [{ type: "condition" as const, id: "c1", field, operator, value }],
})

describe("automation/triggers", () => {
  test("every trigger has its own readable name and at least one field", () => {
    const { triggers } = workflowCatalogueSchema.parse(describeWorkflowCatalogue())
    expect(triggers.map((trigger) => trigger.event)).toEqual([...WORKFLOW_TRIGGER_EVENTS])
    expect(new Set(triggers.map((trigger) => trigger.label)).size).toBe(triggers.length)
    for (const trigger of triggers) {
      expect(trigger.label).toMatch(/^[A-Z][A-Za-z ]+$/)
      expect([trigger.event, trigger.fields.length > 0]).toEqual([trigger.event, true])
      const names = trigger.fields.map((field) => field.name)
      expect([trigger.event, new Set(names).size]).toEqual([trigger.event, names.length])
    }
  })

  test("tickets, bookings, articles and custom records can be told apart by their fields", () => {
    const fieldsOf = (event: string) => describeWorkflowTrigger(event).fields.map((f) => f.name)
    expect(fieldsOf("ticket.created")).toContain("priority")
    expect(fieldsOf("ticket.commented")).toContain("comment.isInternal")
    expect(fieldsOf("booking.created")).toContain("inviteeEmail")
    expect(fieldsOf("article.published")).toContain("status")
    expect(fieldsOf("custom_record.updated")).toContain("objectType")
  })

  test("nobody is asked to type an id, or to guess a value from a fixed list", () => {
    const fields = WORKFLOW_TRIGGER_EVENTS.flatMap((event) => describeWorkflowTrigger(event).fields)
    for (const { name, type } of fields) {
      expect([name, type === "user" || type === "record"]).toEqual([name, /Id$/.test(name)])
    }
    const choicesOf = (event: string, name: string) =>
      describeWorkflowTrigger(event).fields.find((field) => field.name === name)?.options
    expect(choicesOf("deal.stage_changed", "stage")).toContainEqual({ value: "won", label: "Won" })
    expect(choicesOf("task.updated", "status")).toContainEqual({
      value: "in_progress",
      label: "In progress",
    })
    expect(choicesOf("lead.created", "source")).toContainEqual({
      value: "whatsapp",
      label: "WhatsApp",
    })
  })

  test("writing to the record is offered only where it can work", () => {
    expect(describeWorkflowTrigger("deal.updated").actions).toEqual([
      "create_task",
      "update_field",
      "add_tag",
      "notify",
    ])
    for (const event of [
      "ticket.created",
      "booking.created",
      "custom_record.updated",
      "deal.deleted",
    ]) {
      expect([event, describeWorkflowTrigger(event).actions]).toEqual([
        event,
        ["create_task", "notify"],
      ])
    }
  })

  test("an impossible pair is explained in a sentence", () => {
    expect(explainImpossibleAction("ticket.created", [{ type: "notify" }])).toBeNull()
    expect(
      explainImpossibleAction("ticket.created", [{ type: "notify" }, { type: "update_field" }]),
    ).toBe(
      '"Update a field on the record" does not work with the trigger "Ticket created". Remove this action or choose another trigger.',
    )
  })

  test("a retired trigger keeps a readable name and cannot be switched on", () => {
    const { triggers, unavailableTriggers } = describeWorkflowCatalogue()
    expect(unavailableTriggers.map((trigger) => trigger.event)).toEqual(
      Object.values(UnavailableEvents),
    )
    for (const { event } of unavailableTriggers) {
      expect(triggers.some((trigger) => trigger.event === event)).toBe(false)
    }
    expect(describeEventName("person.merged")).toBe("People merged")
    expect(explainWhyItCannotRun("person.merged", [])).toBe(
      'The trigger "People merged" is not available. Choose another trigger first.',
    )
    expect(explainWhyItCannotRun("deal.won", [{ type: "add_tag" }])).toBeNull()
  })
})

describe("automation/conditions on nested values", () => {
  const event = {
    eventId: "e1",
    event: "custom_record.updated",
    workspaceId: "w1",
    before: { displayName: "Acme", fieldValues: { budget: 10, region: "EU" } },
    after: { displayName: "Acme", fieldValues: { budget: 500 } },
  }

  test("a custom field is reachable, now and before", () => {
    expect(matchesWorkflowConditions(when("fieldValues.budget", "gt", 100), event)).toBe(true)
    expect(matchesWorkflowConditions(when("before.fieldValues.budget", "lt", 100), event)).toBe(
      true,
    )
    expect(matchesWorkflowConditions(when("after.fieldValues.budget", "eq", 500), event)).toBe(true)
  })

  test("a custom field that was emptied does not come back from the old record", () => {
    expect(matchesWorkflowConditions(when("fieldValues.region", "isEmpty"), event)).toBe(true)
    expect(toWorkflowConditionRecord(event)["before.fieldValues.region"]).toBe("EU")
  })

  test("lists and dates are values, not something to unfold", () => {
    const record = toWorkflowConditionRecord({
      ...event,
      before: undefined,
      after: { stages: [{ id: "s1" }], startsAt: new Date("2026-01-01T00:00:00Z") },
    })
    expect(Object.keys(record).filter((key) => !key.startsWith("event."))).toEqual([
      "stages",
      "startsAt",
      "after.stages",
      "after.startsAt",
    ])
  })
})
