import { describe, expect, test } from "bun:test"
import type { Session, WorkspaceRole } from "@unsealed-crm/auth"
import type { McpSession } from "./auth"
import { createDevMcpRuntime, DEV_WORKSPACE_ID, type DevMcpRuntimeOptions } from "./test-runtime"
import { createMcpToolset } from "./tools"

/**
 * PROPERTY 2 — an MCP write does not write.
 *
 * These tests run the REAL `createAiGovernanceService` (see
 * `test-runtime.ts`): only the store underneath it is in memory. So what is
 * asserted here is the actual governance behaviour, not a stub's:
 * `requestAction` queues an `ai_action_request` with status `pending` and
 * returns, the applier is never reached, and the fixture records are
 * byte-identical afterwards.
 *
 * The apply seam is welded shut on both sides: the runtime types
 * `governance` as `AiActionProposalPort` (one method, `requestAction`), and
 * the dev applier throws and counts. There is no path from a tool call to
 * a record.
 */

function callerFor(actorId: string, role: WorkspaceRole): McpSession {
  const session: Session = {
    user: { id: actorId, email: `${actorId}@unsealed.test` },
    memberships: [{ workspaceId: DEV_WORKSPACE_ID, role }],
    workspaceId: DEV_WORKSPACE_ID,
  }
  return { session, correlationId: `corr_${actorId}`, clientId: "claude-desktop" }
}

function setup(options: DevMcpRuntimeOptions = {}) {
  const dev = createDevMcpRuntime(options)
  return { dev, toolset: createMcpToolset(dev.runtime), before: JSON.stringify(dev.dataset) }
}

type ProposalResult = {
  request: Record<string, unknown>
  policyMode: string
  applied: boolean
  note: string
}

describe("mcp/governed-writes", () => {
  test("propose_create_task queues a pending request and changes nothing", async () => {
    const { dev, toolset, before } = setup()
    const outcome = await toolset.call(
      "unsealed_crm_propose_create_task",
      { title: "Send the signed order form", priority: "high", rationale: "Ada asked on the call" },
      callerFor("user_member", "member"),
    )
    const result = outcome.result as ProposalResult

    expect(result.request.status).toBe("pending")
    expect(result.policyMode).toBe("require_approval")
    expect(result.applied).toBe(false)
    expect(result.note).toContain("Nothing has changed yet")

    // One queued proposal...
    expect(dev.requests).toHaveLength(1)
    expect(dev.requests[0]).toMatchObject({
      workspaceId: DEV_WORKSPACE_ID,
      objectType: "task",
      action: "create",
      status: "pending",
      // The permissions are the human's; the actor TYPE is the machine's,
      // which is what stops it approving anything.
      actorId: "user_member",
      actorType: "agent",
      agentId: "claude-desktop",
      requestedRole: "member",
    })
    expect(dev.requests[0]?.after).toEqual({
      title: "Send the signed order form",
      assigneeId: "user_member",
      priority: "high",
    })

    // ...and not one changed record.
    expect(JSON.stringify(dev.dataset)).toBe(before)
    expect(dev.applyAttempts()).toBe(0)
  })

  test("propose_update_record records before and after, and still writes nothing", async () => {
    const { dev, toolset, before } = setup()
    const outcome = await toolset.call(
      "unsealed_crm_propose_update_record",
      {
        objectType: "deal",
        recordId: "deal_1",
        after: { stage: "negotiation" },
        rationale: "They verbally agreed the scope",
      },
      callerFor("user_member", "member"),
    )
    const result = outcome.result as ProposalResult
    expect(result.request.status).toBe("pending")
    expect(dev.requests[0]).toMatchObject({
      objectType: "deal",
      recordId: "deal_1",
      action: "update",
    })
    expect(dev.requests[0]?.before).toEqual({ stage: "proposal" })
    expect(dev.requests[0]?.after).toEqual({ stage: "negotiation" })

    // The deal itself is untouched — the whole point.
    expect(dev.dataset.deal?.find((row) => row.id === "deal_1")?.stage).toBe("proposal")
    expect(JSON.stringify(dev.dataset)).toBe(before)
    expect(dev.applyAttempts()).toBe(0)
  })

  test("propose_create_record refuses a proposal governance would not accept", async () => {
    const { dev, toolset } = setup()
    // `create` may not name a record — governance's own schema says so,
    // and MCP does not get to relax it.
    await expect(
      toolset.call(
        "unsealed_crm_propose_create_record",
        { objectType: "person", values: {}, rationale: "" },
        callerFor("user_member", "member"),
      ),
    ).rejects.toThrow()
    expect(dev.requests).toHaveLength(0)
  })

  test("the proposal is attributable: audit trail names actor, model surface and request", async () => {
    const { dev, toolset } = setup()
    await toolset.call(
      "unsealed_crm_propose_create_task",
      { title: "Follow up", rationale: "asked on the call" },
      callerFor("user_member", "member"),
    )
    const governanceRow = dev.auditLog.find((entry) => entry.object === "ai_action_request")
    expect(governanceRow).toMatchObject({ action: "request", source: "ai", actorId: "user_member" })
    const mcpRow = dev.auditLog.find((entry) => entry.object === "mcp_tool")
    expect(mcpRow).toMatchObject({ action: "tool_call", source: "mcp", actorId: "user_member" })
    expect(mcpRow?.after).toMatchObject({ outcome: "succeeded", access: "propose" })
  })

  test("a proposer whose membership cannot be resolved is refused, not defaulted", async () => {
    const { dev, toolset } = setup()
    // The session claims `member`; the workspace no longer knows them.
    // `resolveActorRole` returns null and governance refuses rather than
    // falling back to a role.
    await expect(
      toolset.call(
        "unsealed_crm_propose_create_task",
        { title: "x", rationale: "y" },
        callerFor("user_departed", "member"),
      ),
    ).rejects.toThrow()
    expect(dev.requests).toHaveLength(0)
    expect(dev.applyAttempts()).toBe(0)
  })

  test("a policy that applies changes without asking does not count for outside programs", async () => {
    const policies = [
      {
        id: "pol_1",
        workspaceId: DEV_WORKSPACE_ID,
        objectType: "*",
        action: "*",
        mode: "auto_apply",
      },
    ]
    const { dev, toolset } = setup({ policies })
    const outcome = await toolset.call(
      "unsealed_crm_propose_create_task",
      { title: "Call Ada", rationale: "she asked" },
      callerFor("user_dev", "owner"),
    )
    expect((outcome.result as ProposalResult).request.status).toBe("pending")
    expect(dev.applyAttempts()).toBe(0)
  })

  test("whoever approves sees what every field holds now, also when no report knows the field", async () => {
    const { dev, toolset } = setup()
    const ada = dev.dataset.person?.find((row) => row.id === "per_1")
    ada!.notes = "Allergic to nuts. Never call before ten."
    const fields = toolset.get("unsealed_crm_describe_objects")
    const described = await fields!.handler({}, {
      service: { workspaceId: DEV_WORKSPACE_ID, actorId: "user_member", role: "member" },
    } as Parameters<NonNullable<typeof fields>["handler"]>[1])
    expect(JSON.stringify(described.result)).not.toContain("notes")

    const propose = (args: Record<string, unknown>) =>
      toolset.call(
        "unsealed_crm_propose_update_record",
        {
          objectType: "person",
          recordId: "per_1",
          after: { notes: "Likes tea", preferredChannel: "email" },
          rationale: "She said so",
          ...args,
        },
        callerFor("user_member", "member"),
      )
    await propose({})
    expect(dev.requests[0]?.before).toEqual({
      notes: "Allergic to nuts. Never call before ten.",
      preferredChannel: null,
    })
    // What an assistant believes the old value was has no place in the proposal.
    await expect(propose({ before: { notes: "" } })).rejects.toThrow("before")
    expect(dev.requests).toHaveLength(1)
  })

  test("an id that leads nowhere comes back to the assistant, not to the approver", async () => {
    const { dev, toolset } = setup()
    const propose = (after: Record<string, unknown>) =>
      toolset.call(
        "unsealed_crm_propose_update_record",
        { objectType: "person", recordId: "per_1", after, rationale: "x" },
        callerFor("user_member", "member"),
      )
    await expect(propose({ companyId: "Harbour Systems" })).rejects.toThrow("There is no company")
    // com_2 exists, and this member may not see it.
    await expect(propose({ companyId: "com_2" })).rejects.toThrow("There is no company")
    await expect(propose({ ownerId: "Sarah" })).rejects.toThrow("Nobody in this workspace")
    await expect(
      toolset.call(
        "unsealed_crm_propose_create_record",
        { objectType: "person", values: { firstName: "Bo", ownerId: "Sarah" }, rationale: "x" },
        callerFor("user_member", "member"),
      ),
    ).rejects.toThrow("Nobody in this workspace")
    expect(dev.requests).toHaveLength(0)
    await propose({ companyId: "com_1", ownerId: "user_viewer" })
    await propose({ companyId: null, ownerId: null })
    expect(dev.requests).toHaveLength(2)
  })

  test("nobody can propose a change to a record they cannot see", async () => {
    const { dev, toolset } = setup()
    const propose = (recordId: string) =>
      toolset
        .call(
          "unsealed_crm_propose_update_record",
          { objectType: "deal", recordId, after: { stage: "won" }, rationale: "x" },
          callerFor("user_member", "member"),
        )
        .then(() => "queued")
        .catch((err: unknown) => (err as Error).message)
    const hidden = dev.dataset.deal?.find((row) => row.ownerId !== "user_member")
    expect(hidden).toBeDefined()
    // The same words for both, or the answer would tell which ids exist.
    expect(await propose(hidden?.id ?? "")).toBe(await propose("deal_404"))
    expect(await propose("deal_404")).toContain("There is no deal with this id")
    expect(dev.requests).toHaveLength(0)
  })

  test("only what an approval can carry out is offered", async () => {
    const { toolset } = setup({ changeableObjects: ["person"] })
    expect(toolset.get("unsealed_crm_propose_create_task")).toBeUndefined()
    const create = toolset.get("unsealed_crm_propose_create_record")
    expect(create?.inputSchema.properties.objectType).toMatchObject({ enum: ["person"] })
    await expect(
      toolset.call(
        "unsealed_crm_propose_create_record",
        { objectType: "deal", values: { name: "Big one" }, rationale: "x" },
        callerFor("user_member", "member"),
      ),
    ).rejects.toThrow('Changes to "deal" are not possible yet. Possible: person.')
    expect(setup({ changeableObjects: [] }).toolset.tools.map((tool) => tool.access)).not.toContain(
      "propose",
    )
  })

  test("a field the record does not have comes back to the assistant, not to the approver", async () => {
    const { dev, toolset } = setup()
    const propose = (values: Record<string, unknown>) =>
      toolset.call(
        "unsealed_crm_propose_create_record",
        { objectType: "person", values, rationale: "met at the fair" },
        callerFor("user_member", "member"),
      )
    await expect(propose({ name: "Ada" })).rejects.toThrow('A person has no field "name"')
    await expect(propose({ lastName: "Lovelace" })).rejects.toThrow("firstName")
    expect(dev.requests).toHaveLength(0)
    await propose({ firstName: "Ada", lastName: "Lovelace" })
    // As proposed, without the defaults the service will add.
    expect(dev.requests[0]?.after).toEqual({ firstName: "Ada", lastName: "Lovelace" })
  })
})
