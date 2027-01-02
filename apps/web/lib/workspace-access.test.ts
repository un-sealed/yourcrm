import { describe, expect, test } from "bun:test"
import { deniedReason, minimumRoleFor, roleCan, roleFromMemberships } from "./workspace-access"

describe("workspace-access/roleCan", () => {
  test("mirrors the server's foundation policy", () => {
    expect(roleCan("viewer", "read")).toBe(true)
    expect(roleCan("viewer", "create")).toBe(false)
    expect(roleCan("member", "create")).toBe(true)
    expect(roleCan("member", "send_external")).toBe(true)
    expect(roleCan("member", "delete")).toBe(false)
    expect(roleCan("member", "admin")).toBe(false)
    expect(roleCan("admin", "delete")).toBe(true)
    expect(roleCan("admin", "admin")).toBe(true)
    expect(roleCan("owner", "admin")).toBe(true)
  })

  test("an unknown or missing role is a viewer", () => {
    expect(roleCan(undefined, "create")).toBe(false)
    expect(roleCan("superuser", "create")).toBe(false)
    expect(roleCan(null, "read")).toBe(true)
  })
})

describe("workspace-access/deniedReason", () => {
  test("is null when allowed and names who can do it otherwise", () => {
    expect(deniedReason("admin", "admin")).toBeNull()
    expect(deniedReason("member", "delete")).toContain("admin or owner")
    expect(deniedReason("viewer", "create")).toContain("member, admin or owner")
    expect(minimumRoleFor("admin")).toBe("admin")
    expect(minimumRoleFor("read")).toBe("viewer")
  })
})

describe("workspace-access/roleFromMemberships", () => {
  const memberships = [
    { workspaceId: "ws_a", role: "owner" },
    { workspaceId: "ws_b", role: "member" },
  ]

  test("picks the role in the ACTIVE workspace", () => {
    expect(roleFromMemberships(memberships, "ws_a")).toBe("owner")
    expect(roleFromMemberships(memberships, "ws_b")).toBe("member")
  })

  test("falls back to viewer when there is no workspace or membership", () => {
    expect(roleFromMemberships(memberships, null)).toBe("viewer")
    expect(roleFromMemberships(memberships, "ws_other")).toBe("viewer")
    expect(roleFromMemberships(undefined, "ws_a")).toBe("viewer")
    expect(roleFromMemberships([{ workspaceId: "ws_a", role: "root" }], "ws_a")).toBe("viewer")
  })
})
