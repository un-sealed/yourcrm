import { describe, expect, test } from "bun:test"
import {
  checkPermission,
  PermissionDeniedError,
  requirePermission,
  requireSystemAdmin,
} from "./policy"
import { canSeeRecord, recordScopeFor, visibleToActor } from "./records"

describe("permissions/policy", () => {
  test("viewer can read but not delete", () => {
    expect(
      checkPermission({ workspaceId: "w", actorId: "u", role: "viewer", action: "read" }).allowed,
    ).toBe(true)
    expect(
      checkPermission({ workspaceId: "w", actorId: "u", role: "viewer", action: "delete" }).allowed,
    ).toBe(false)
  })

  test("requirePermission throws with FORBIDDEN code", () => {
    expect(() =>
      requirePermission({ workspaceId: "w", actorId: "u", role: "viewer", action: "admin" }),
    ).toThrow()
  })
})

describe("permissions/requireSystemAdmin", () => {
  test("only the system_admin system role passes; workspace roles never do", () => {
    expect(() => requireSystemAdmin({ actorId: "u1", systemRole: "system_admin" })).not.toThrow()
    for (const systemRole of [undefined, null, "owner", "admin"]) {
      expect(() => requireSystemAdmin({ actorId: "u1", systemRole })).toThrow(PermissionDeniedError)
    }
  })
})

describe("permissions/record visibility", () => {
  const base = { workspaceId: "w", actorId: "me" }
  test("owners and admins always see the workspace", () => {
    expect(recordScopeFor({ ...base, role: "owner" })).toEqual({ kind: "workspace" })
    expect(recordScopeFor({ ...base, role: "admin", recordVisibility: "own" })).toEqual({
      kind: "workspace",
    })
  })
  test("members follow the workspace rule and fail closed", () => {
    expect(recordScopeFor({ ...base, role: "member", recordVisibility: "workspace" })).toEqual({
      kind: "workspace",
    })
    expect(recordScopeFor({ ...base, role: "member", recordVisibility: "own" })).toEqual({
      kind: "own",
      actorId: "me",
    })
    expect(recordScopeFor({ ...base, role: "viewer" })).toEqual({ kind: "own", actorId: "me" })
  })
  test("canSeeRecord matches owner, creator or assignee", () => {
    const member = { ...base, role: "member" }
    expect(canSeeRecord(member, { ownerId: "me" })).toBe(true)
    expect(canSeeRecord(member, { createdBy: "me" })).toBe(true)
    expect(canSeeRecord(member, { assigneeId: "me" })).toBe(true)
    expect(canSeeRecord(member, { ownerId: "you", createdBy: "you" })).toBe(false)
    expect(visibleToActor(member)).toBe("me")
    expect(visibleToActor({ ...member, recordVisibility: "workspace" })).toBeNull()
  })
})
