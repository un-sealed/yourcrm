import { describe, expect, test } from "bun:test"
import {
  aiDiffRows,
  aiLabel,
  canDecide,
  canRevert,
  describeAiProposer,
  describeAiRequest,
  formatAiValue,
  AI_POLICY_LABELS,
  AI_STATUS_LABELS,
  type AiActionRequest,
} from "./types"

function makeRequest(overrides: Partial<AiActionRequest> = {}): AiActionRequest {
  return {
    id: "airq_1",
    workspaceId: "ws",
    actorType: "agent",
    actorId: "user_1",
    agentId: "data-hygiene",
    model: "claude-sonnet-4-6",
    runId: "run_1",
    correlationId: null,
    objectType: "person",
    recordId: "person_1",
    action: "update",
    before: { title: "CEO" },
    after: { title: "CTO" },
    rationale: "Signature says CTO.",
    status: "pending",
    policyMode: "require_approval",
    requestedRole: "member",
    expiresAt: null,
    decidedAt: null,
    appliedAt: null,
    applyError: null,
    revertedAt: null,
    createdAt: "2026-09-19T10:00:00.000Z",
    updatedAt: "2026-09-19T10:00:00.000Z",
    ...overrides,
  }
}

describe("ai governance/diff", () => {
  test("a changed field is marked changed", () => {
    expect(aiDiffRows({ title: "CEO" }, { title: "CTO" })).toEqual([
      { field: "title", before: "CEO", after: "CTO", changed: true },
    ])
  })

  test("a removed field is shown, not hidden", () => {
    const rows = aiDiffRows({ title: "CEO", notes: "keep" }, { title: "CTO" })
    expect(rows.map((r) => r.field)).toEqual(["notes", "title"])
    expect(rows.find((r) => r.field === "notes")).toEqual({
      field: "notes",
      before: "keep",
      after: "—",
      changed: true,
    })
  })

  test("unchanged fields are listed but not flagged", () => {
    const rows = aiDiffRows({ title: "CEO", city: "Berlin" }, { title: "CTO", city: "Berlin" })
    expect(rows.filter((r) => r.changed).map((r) => r.field)).toEqual(["title"])
  })

  test("a whole-record create or delete becomes one honest row", () => {
    expect(aiDiffRows(null, "a new person")).toEqual([
      { field: "record", before: "—", after: "a new person", changed: true },
    ])
    expect(aiDiffRows(null, null)).toEqual([])
  })

  test("values render without leaking JSON noise for scalars", () => {
    expect(formatAiValue("x")).toBe("x")
    expect(formatAiValue(3)).toBe("3")
    expect(formatAiValue(null)).toBe("—")
  })

  test("other values are words too, not JSON", () => {
    expect(formatAiValue(true)).toBe("Yes")
    expect(formatAiValue(false)).toBe("No")
    expect(formatAiValue(["vip", "partner"])).toBe("vip, partner")
    expect(formatAiValue([])).toBe("—")
    expect(formatAiValue({ streetName: "Main St", zip: null })).toBe("Street name: Main St\nZip: —")
    const time = "2027-01-02T10:00:00.000Z"
    expect(formatAiValue(time)).toBe(new Date(time).toLocaleString())
    // A date without a time is a day, and a day has no time zone to convert.
    expect(formatAiValue("2027-01-02")).toBe("2027-01-02")
  })

  test("a change too small to see is still marked as a change", () => {
    const rows = aiDiffRows(
      { dueAt: "2027-01-02T10:00:00.000Z" },
      { dueAt: "2027-01-02T10:00:00.400Z" },
    )
    expect(rows[0]?.changed).toBe(true)
    // Nothing and an empty text look the same and mean the same.
    expect(aiDiffRows({ title: null }, { title: "" })[0]?.changed).toBe(false)
  })
})

describe("ai governance/summaries", () => {
  test("a single-field change reads as a sentence", () => {
    expect(describeAiRequest(makeRequest())).toBe("Update person: title → CTO")
  })

  test("several changes are counted rather than listed", () => {
    const request = makeRequest({
      before: { title: "CEO", city: "Berlin" },
      after: { title: "CTO", city: "Munich" },
    })
    expect(describeAiRequest(request)).toBe("Update person: 2 fields")
  })

  test("field names are words, and a long value stays in the table", () => {
    const only = (before: unknown, after: unknown) =>
      describeAiRequest(makeRequest({ before, after }))
    expect(only({ jobTitle: "CEO" }, { jobTitle: "CTO" })).toBe("Update person: job title → CTO")
    expect(only({ notes: "" }, { notes: "x".repeat(61) })).toBe("Update person: notes")
    expect(only({ notes: "" }, { notes: "one\ntwo" })).toBe("Update person: notes")
    expect(aiLabel("job_title")).toBe("Job title")
    expect(aiLabel("ownerId")).toBe("Owner")
    expect(aiLabel("send_external")).toBe("Send external")
  })

  test("the proposer is a name or words, never an id", () => {
    const agent = makeRequest({ agentId: "agent-1", model: null })
    expect(describeAiProposer(agent, { "agent-1": "Data hygiene" })).toBe("Data hygiene")
    expect(describeAiProposer(agent)).toBe("An AI agent")
    expect(describeAiProposer(makeRequest({ actorType: "user", agentId: null, model: null }))).toBe(
      "A person",
    )
    // The API sends the model to system admins only.
    expect(describeAiProposer(makeRequest())).toBe("An AI agent · claude-sonnet-4-6")
  })

  test("every status and rule the API knows has words", () => {
    for (const status of ["pending", "approved", "rejected", "applied", "reverted", "expired"]) {
      expect(AI_STATUS_LABELS[status]).toBeDefined()
    }
    for (const mode of ["require_approval", "auto_apply", "forbidden"]) {
      expect(AI_POLICY_LABELS[mode]).toBeDefined()
    }
  })

  test("only a pending request can be decided, only an applied one undone", () => {
    expect(canDecide(makeRequest())).toBe(true)
    expect(canDecide(makeRequest({ status: "applied" }))).toBe(false)
    expect(canRevert(makeRequest({ status: "applied" }))).toBe(true)
    expect(canRevert(makeRequest({ status: "pending" }))).toBe(false)
  })
})
