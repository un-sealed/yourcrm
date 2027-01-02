import { describe, expect, test } from "bun:test"
import { useUiStore } from "./store"

describe("web/store", () => {
  test("the sidebar opens and closes", () => {
    const { sidebarOpen, toggleSidebar } = useUiStore.getState()
    toggleSidebar()
    expect(useUiStore.getState().sidebarOpen).toBe(!sidebarOpen)
  })
})
