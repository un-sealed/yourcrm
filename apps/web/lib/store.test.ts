import { describe, expect, test } from "bun:test"
import { useUiStore, useWorkspaceStore } from "./store"

describe("web/store", () => {
  test("workspace selection updates", () => {
    useWorkspaceStore.getState().setWorkspace("ws-1", "Acme")
    expect(useWorkspaceStore.getState().workspaceId).toBe("ws-1")
  })

  test("the sidebar opens and closes", () => {
    const { sidebarOpen, toggleSidebar } = useUiStore.getState()
    toggleSidebar()
    expect(useUiStore.getState().sidebarOpen).toBe(!sidebarOpen)
  })
})
