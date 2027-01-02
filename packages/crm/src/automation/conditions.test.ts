import { describe, expect, test } from "bun:test"
import {
  matchesWorkflowConditions,
  matchesWorkflowTrigger,
  renderWorkflowTemplate,
  toWorkflowConditionRecord,
} from "./conditions"
import { workflowFilterTreeSchema } from "./schemas"
import type { WorkflowTriggerEnvelope } from "./types"

const event: WorkflowTriggerEnvelope = {
  eventId: "evt_1",
  event: "deal.stage_changed",
  workspaceId: "ws_1",
  actorId: "user_1",
  entityType: "deal",
  entityId: "deal_1",
  before: { stage: "proposal", amount: 1000 },
  after: { stage: "won", amount: 5000, title: "Acme renewal" },
}

function group(children: unknown[], combinator: "and" | "or" = "and") {
  return { type: "group", id: "g1", combinator, children }
}

function condition(field: string, operator: string, value?: unknown) {
  return { type: "condition", id: `c-${field}-${operator}`, field, operator, value }
}

describe("automation/condition-record", () => {
  test("after-state wins, with before./after./event. prefixes available", () => {
    const record = toWorkflowConditionRecord(event)
    expect(record.stage).toBe("won")
    expect(record["before.stage"]).toBe("proposal")
    expect(record["after.stage"]).toBe("won")
    expect(record["event.name"]).toBe("deal.stage_changed")
    expect(record["event.entityId"]).toBe("deal_1")
    expect(record["event.actorType"]).toBe("user")
  })
})

describe("automation/conditions", () => {
  test("absent conditions and an empty group both mean always", () => {
    expect(matchesWorkflowConditions(null, event)).toBe(true)
    expect(matchesWorkflowConditions(undefined, event)).toBe(true)
    expect(matchesWorkflowConditions(group([]), event)).toBe(true)
  })

  test("a malformed tree never fires actions", () => {
    expect(matchesWorkflowConditions({ nope: true }, event)).toBe(false)
    expect(matchesWorkflowConditions(condition("stage", "eq", "won"), event)).toBe(false)
  })

  test("an unknown operator is false, not true", () => {
    expect(matchesWorkflowConditions(group([condition("stage", "matches", "w")]), event)).toBe(
      false,
    )
  })

  test("equality is case-insensitive and type-tolerant", () => {
    expect(matchesWorkflowConditions(group([condition("stage", "eq", "WON")]), event)).toBe(true)
    expect(matchesWorkflowConditions(group([condition("amount", "eq", "5000")]), event)).toBe(true)
    expect(matchesWorkflowConditions(group([condition("stage", "neq", "lost")]), event)).toBe(true)
  })

  test("text operators", () => {
    expect(matchesWorkflowConditions(group([condition("title", "contains", "renew")]), event)).toBe(
      true,
    )
    expect(
      matchesWorkflowConditions(group([condition("title", "startsWith", "acme")]), event),
    ).toBe(true)
    expect(matchesWorkflowConditions(group([condition("title", "endsWith", "xyz")]), event)).toBe(
      false,
    )
  })

  test("numeric comparison and between", () => {
    expect(matchesWorkflowConditions(group([condition("amount", "gt", 1000)]), event)).toBe(true)
    expect(matchesWorkflowConditions(group([condition("amount", "lte", 4999)]), event)).toBe(false)
    expect(
      matchesWorkflowConditions(group([condition("amount", "between", [1000, 10000])]), event),
    ).toBe(true)
  })

  test("membership and emptiness", () => {
    expect(
      matchesWorkflowConditions(group([condition("stage", "in", ["won", "lost"])]), event),
    ).toBe(true)
    expect(matchesWorkflowConditions(group([condition("stage", "notIn", ["won"])]), event)).toBe(
      false,
    )
    expect(matchesWorkflowConditions(group([condition("missing", "isEmpty")]), event)).toBe(true)
    expect(matchesWorkflowConditions(group([condition("stage", "isNotEmpty")]), event)).toBe(true)
  })

  test("and/or groups nest", () => {
    const tree = group([
      condition("stage", "eq", "won"),
      group([condition("amount", "gt", 100000), condition("title", "contains", "acme")], "or"),
    ])
    expect(matchesWorkflowConditions(tree, event)).toBe(true)
    const failing = group([condition("stage", "eq", "won"), condition("amount", "gt", 100000)])
    expect(matchesWorkflowConditions(failing, event)).toBe(false)
  })

  test("change detection uses the before. prefix", () => {
    const tree = group([
      condition("before.stage", "eq", "proposal"),
      condition("stage", "eq", "won"),
    ])
    expect(matchesWorkflowConditions(tree, event)).toBe(true)
  })
})

describe("automation/trigger-match", () => {
  test("event name must match", () => {
    expect(matchesWorkflowTrigger({ triggerEvent: "deal.stage_changed" }, event)).toBe(true)
    expect(matchesWorkflowTrigger({ triggerEvent: "deal.won" }, event)).toBe(false)
  })

  test("entity type narrows only when set", () => {
    const base = { triggerEvent: "deal.stage_changed" }
    expect(matchesWorkflowTrigger({ ...base, triggerEntityType: null }, event)).toBe(true)
    expect(matchesWorkflowTrigger({ ...base, triggerEntityType: "deal" }, event)).toBe(true)
    expect(matchesWorkflowTrigger({ ...base, triggerEntityType: "person" }, event)).toBe(false)
  })
})

describe("automation/template", () => {
  test("placeholders resolve from the triggering record", () => {
    const record = toWorkflowConditionRecord(event)
    expect(renderWorkflowTemplate("Follow up on {{title}} ({{stage}})", record)).toBe(
      "Follow up on Acme renewal (won)",
    )
  })

  test("unknown and non-scalar fields render empty, never the placeholder", () => {
    expect(renderWorkflowTemplate("x{{nope}}y", {})).toBe("xy")
    expect(renderWorkflowTemplate("x{{obj}}y", { obj: { a: 1 } })).toBe("xy")
  })

  test("the longest key of a custom field fits in a placeholder and in a condition", () => {
    const field = `before.fieldValues.${"k".repeat(128)}`
    expect(renderWorkflowTemplate(`It was {{${field}}}`, { [field]: "red" })).toBe("It was red")
    const condition = { type: "condition", id: "c", field, operator: "eq", value: "red" }
    const tree = { type: "group", id: "g", combinator: "and", children: [condition] }
    expect(workflowFilterTreeSchema.safeParse(tree).error).toBeUndefined()
  })

  test("only [\\w.] is accepted inside the braces", () => {
    expect(renderWorkflowTemplate("{{ a.b }}", { "a.b": "ok" })).toBe("ok")
    expect(renderWorkflowTemplate("{{values.a1-b2}}", { "values.a1-b2": "ok" })).toBe("ok")
    expect(renderWorkflowTemplate("{{drop table}}", {})).toBe("{{drop table}}")
  })
})

describe("automation/conditions compare what people write", () => {
  const holds = (actual: unknown, operator: string, value: unknown) =>
    matchesWorkflowConditions(
      {
        type: "group",
        id: "g",
        combinator: "and",
        children: [{ type: "condition", id: "c", field: "field", operator, value }],
      },
      { event: "deal.updated", workspaceId: "ws_1", after: { field: actual } } as never,
    )

  test("a day means the whole day", () => {
    for (const start of ["2027-01-02T10:30:00.000Z", new Date("2027-01-02T10:30:00.000Z")]) {
      expect(holds(start, "eq", "2027-01-02")).toBe(true)
      expect(holds(start, "neq", "2027-01-02")).toBe(false)
      expect(holds(start, "lte", "2027-01-02")).toBe(true)
      expect(holds(start, "gt", "2027-01-02")).toBe(false)
      expect(holds(start, "gt", "2027-01-01")).toBe(true)
      expect(holds(start, "between", ["2027-01-01", "2027-01-02"])).toBe(true)
      expect(holds(start, "eq", "2027-01-03")).toBe(false)
    }
    expect(holds("2027-01-02", "eq", "2027-01-02")).toBe(true)
    expect(holds(null, "lte", "2027-01-02")).toBe(false)
    // With a time in the condition the time counts.
    expect(holds("2027-01-02T10:30:00.000Z", "gt", "2027-01-02T11:00:00.000Z")).toBe(false)
  })

  test("an amount is a number, a code is not", () => {
    expect(holds("1200.00", "eq", "1200")).toBe(true)
    expect(holds("1200.50", "eq", 1200.5)).toBe(true)
    expect(holds("1200.00", "neq", "1200")).toBe(false)
    expect(holds("1200.00", "in", "900, 1200")).toBe(true)
    expect(holds("007", "eq", "7")).toBe(false)
    expect(holds("0.00", "eq", "")).toBe(false)
  })
})
