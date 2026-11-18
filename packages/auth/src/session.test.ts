import { describe, expect, test } from "bun:test"
import { devSession, isSystemAdmin, requireWorkspace, roleInWorkspace } from "./session"

describe("auth/session", () => {
  test("dev session carries an active workspace", () => {
    expect(requireWorkspace(devSession())).toBe("ws_dev")
  })

  test("missing workspace throws", () => {
    expect(() => requireWorkspace({ ...devSession(), workspaceId: undefined })).toThrow()
  })

  test("role resolves from memberships", () => {
    expect(roleInWorkspace(devSession())).toBe("owner")
  })
})

describe("auth/isSystemAdmin", () => {
  test("reads the installation-wide role, never the workspace role", () => {
    expect(
      isSystemAdmin(devSession({ user: { id: "u", email: "a@b.c", systemRole: "system_admin" } })),
    ).toBe(true)
    expect(isSystemAdmin(devSession())).toBe(false)
    expect(isSystemAdmin(null)).toBe(false)
  })
})
