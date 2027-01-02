import { describe, expect, test } from "bun:test"
import { useUiStore } from "./store"

describe("web/store", () => {
  test("toasts push and dismiss", () => {
    useUiStore.getState().pushToast({ title: "Saved" })
    const [first] = useUiStore.getState().toasts.slice(-1)
    expect(first!.title).toBe("Saved")
    useUiStore.getState().dismissToast(first!.id)
    expect(useUiStore.getState().toasts.find((t) => t.id === first!.id)).toBeUndefined()
  })
})
