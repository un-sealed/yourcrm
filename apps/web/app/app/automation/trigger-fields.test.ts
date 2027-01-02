import { describe, expect, test } from "bun:test"
import type { FilterCondition, FilterTree } from "@unsealed-crm/ui"
import {
  describeActionFit,
  describeConditionProblem,
  fieldsOfCustomObject,
  fieldsOfForm,
  insertableFields,
  insertField,
  missingFields,
  toConditionFields,
  valuesComparedWith,
  withSavedConditions,
  writableFields,
  type TriggerField,
} from "./trigger-fields"
import type { WorkflowCatalogue, WorkflowTrigger } from "./types"

const PRIORITIES = [
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
]
const trigger: WorkflowTrigger = {
  event: "ticket.updated",
  label: "Ticket updated",
  domain: "ticket",
  entityType: "ticket",
  fields: [
    { name: "subject", label: "Subject", type: "text" },
    { name: "priority", label: "Priority", type: "select", options: PRIORITIES },
    { name: "assigneeId", label: "Assignee", type: "user" },
    { name: "requesterId", label: "Requester", type: "record" },
  ],
  hasBefore: true,
  actions: ["create_task", "notify"],
}
const PEOPLE = [{ value: "u1", label: "Ada" }]

const where = (...conditions: Partial<FilterCondition>[]): FilterTree => ({
  type: "group",
  id: "root",
  combinator: "and",
  children: conditions.map((condition, index) => ({
    type: "condition",
    id: `c${index}`,
    field: "subject",
    operator: "eq",
    value: "x",
    ...condition,
  })),
})

describe("automation/condition fields", () => {
  const offered = toConditionFields(trigger, trigger.fields, PEOPLE)
  const field = (name: string) => offered.find((candidate) => candidate.name === name)

  test("the record before the change is offered where the event has one", () => {
    expect(field("before.priority")).toEqual({
      name: "before.priority",
      label: "Priority (before)",
      type: "select",
      options: PRIORITIES,
    })
    const created = toConditionFields({ ...trigger, hasBefore: false }, trigger.fields)
    expect(created.some(({ name }) => name.startsWith("before."))).toBe(false)
    expect(toConditionFields(undefined, [])).toEqual([])
  })

  test("people are chosen by name, and an id can only be there or not", () => {
    expect(field("assigneeId")?.options).toEqual(PEOPLE)
    expect(field("requesterId")?.operators).toEqual(["isEmpty", "isNotEmpty"])
    const withoutPeople = toConditionFields(trigger, trigger.fields)
    expect(withoutPeople.find(({ name }) => name === "assigneeId")?.operators).toEqual([
      "isEmpty",
      "isNotEmpty",
    ])
  })

  test("a saved condition stays visible as what it is", () => {
    const tree = where(
      { field: "stage", value: "won" },
      { field: "event.actorType", value: "user" },
      { field: "after.priority", value: "urgent" },
      { field: "assigneeId", value: "7d3f2f52-6c52-4a53-9d0c-0b1f2f2f2f2f" },
      { field: "priority", value: "critical" },
    )
    const shown = withSavedConditions(offered, tree)
    const label = (name: string) => shown.find((candidate) => candidate.name === name)?.label
    expect(label("stage")).toBe("stage (not in this event)")
    expect(label("event.actorType")).toBe("Changed by")
    expect(shown.find(({ name }) => name === "after.priority")?.options).toEqual(PRIORITIES)
    expect(shown.find(({ name }) => name === "assigneeId")?.options?.at(-1)?.label).toBe(
      "Somebody else",
    )
    expect(shown.find(({ name }) => name === "priority")?.options?.at(-1)?.value).toBe("critical")
    // What is on offer must not change because of one automation.
    expect(field("priority")?.options).toEqual(PRIORITIES)
    expect(missingFields(offered, tree)).toEqual(["stage"])
  })

  test("a condition needs a value, except when it asks for an empty field", () => {
    expect(describeConditionProblem(null)).toBeNull()
    expect(describeConditionProblem(where({ value: "x" }))).toBeNull()
    expect(describeConditionProblem(where({ operator: "isEmpty", value: "" }))).toBeNull()
    expect(describeConditionProblem(where({ value: false }))).toBeNull()
    expect(describeConditionProblem(where({ value: "" }))).toContain("no value")
    expect(describeConditionProblem(where({ operator: "between", value: ["1", ""] }))).toContain(
      "no value",
    )
    expect(describeConditionProblem(where({ operator: "between", value: ["1", "2"] }))).toBeNull()
  })
})

describe("automation/fields people made", () => {
  test("the conditions say which object or form an automation is for", () => {
    const tree = where(
      { field: "objectType", value: "engine" },
      { field: "objectType", operator: "in", value: "engine, car" },
      { field: "objectType", operator: "neq", value: "boat" },
    )
    expect(valuesComparedWith(tree, "objectType")).toEqual(["engine", "car"])
    expect(valuesComparedWith(null, "objectType")).toEqual([])
  })

  test("the fields of a custom object can be compared as what they are", () => {
    const made = (key: string, fieldType: string, options: string[] | null = null) => ({
      id: key,
      objectType: "engine",
      key,
      label: key.toUpperCase(),
      fieldType,
      options,
      defaultValue: null,
      required: false,
      displayOrder: 0,
    })
    const fields = fieldsOfCustomObject("Engine", [
      made("serial", "text"),
      made("power", "number"),
      made("new", "boolean"),
      made("fuel", "select", ["gas", "coal"]),
      made("colours", "multiselect", ["red", "blue"]),
    ])
    expect(fields.map(({ name, label, type }) => [name, label, type])).toEqual([
      ["fieldValues.serial", "SERIAL (Engine)", "text"],
      ["fieldValues.power", "POWER (Engine)", "number"],
      ["fieldValues.new", "NEW (Engine)", "select"],
      ["fieldValues.fuel", "FUEL (Engine)", "select"],
      ["fieldValues.colours", "COLOURS (Engine)", "select"],
    ])
    expect(fields[2]?.options?.map(({ value }) => value)).toEqual(["true", "false"])
    expect(fields[4]?.operators).toEqual(["contains", "isEmpty", "isNotEmpty"])
  })

  test("a form answer is found by the id of its question and shown by its text", () => {
    const [answer] = fieldsOfForm("Contact", [
      { id: "q-1", label: "Budget", fieldType: "textarea", options: null },
    ])
    expect(answer).toEqual({ name: "values.q-1", label: "Budget (Contact)", type: "text" })
    expect(insertField("Call about", answer?.name ?? "")).toBe("Call about {{values.q-1}}")
  })
})

describe("automation/actions for a trigger", () => {
  const deal: WorkflowTrigger = {
    ...trigger,
    entityType: "deal",
    fields: [
      { name: "amount", label: "Amount", type: "number" },
      { name: "ownerId", label: "Owner", type: "user" },
      { name: "companyId", label: "Company", type: "record" },
    ],
    actions: ["create_task", "update_field", "add_tag", "notify"],
  }
  const catalogue = {
    targets: [{ objectType: "deal", fields: ["amount", "ownerId", "companyId", "odd"] }],
  } as unknown as WorkflowCatalogue

  test("fields to write come from the record of the trigger, not from its event name", () => {
    expect(writableFields(catalogue, deal).map(({ label }) => label)).toEqual([
      "Amount",
      "Owner",
      "odd",
    ])
    expect(writableFields(catalogue, deal, "companyId")).toHaveLength(4)
    expect(writableFields(catalogue, trigger)).toEqual([])
    expect(writableFields(null, deal)).toEqual([])
  })

  test("an action that cannot work says so", () => {
    const setOwner = { type: "update_field", field: "ownerId", value: "" } as const
    expect(describeActionFit(setOwner, trigger)).toContain('the trigger "Ticket updated"')
    expect(describeActionFit(setOwner, deal)).toBe("Choose the new value.")
    expect(describeActionFit({ ...setOwner, value: "u1" }, deal)).toBeNull()
    expect(describeActionFit({ type: "notify", title: "" }, trigger)).toContain("title")
    expect(describeActionFit({ type: "notify", title: "Hi" }, undefined)).toBeNull()
  })

  test("only values that read well are offered for a text", () => {
    const fields: TriggerField[] = [...trigger.fields, ...deal.fields]
    expect(insertableFields(fields).map(({ name }) => name)).toEqual([
      "subject",
      "priority",
      "amount",
    ])
    expect(insertField("", "subject")).toBe("{{subject}}")
    expect(insertField("New: ", "subject")).toBe("New: {{subject}}")
  })
})
