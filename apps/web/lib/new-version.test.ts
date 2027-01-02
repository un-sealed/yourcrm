import { describe, expect, test } from "bun:test"
import { createReloadOnce, isMissingPart } from "./new-version"

function named(name: string, message: string): Error {
  return Object.assign(new Error(message), { name })
}

function setup(over: Partial<Parameters<typeof createReloadOnce>[0]> = {}) {
  const store = new Map<string, string>()
  const state = { now: 10_000_000, reloads: 0 }
  const reloadOnce = createReloadOnce({
    storage: () => ({
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
    }),
    now: () => state.now,
    online: () => true,
    reload: () => void state.reloads++,
    ...over,
  })
  return { state, reloadOnce }
}

describe("isMissingPart", () => {
  test("recognises what each browser and bundler says", () => {
    expect(isMissingPart(named("ChunkLoadError", "x"))).toBe(true)
    for (const message of [
      "Loading chunk 42 failed.",
      "Loading CSS chunk 7 failed",
      "Failed to load chunk /_next/static/chunks/a.js from module 12",
      "Failed to fetch dynamically imported module: https://crm.example/a.js",
      "error loading dynamically imported module: https://crm.example/a.js",
      "Importing a module script failed.",
    ]) {
      expect(isMissingPart(new Error(message))).toBe(true)
    }
  })

  test("an ordinary bug is none", () => {
    expect(isMissingPart(new TypeError("rows is null"))).toBe(false)
    expect(isMissingPart("Loading chunk 1 failed")).toBe(false)
  })
})

describe("createReloadOnce", () => {
  test("reloads once, then lets the page speak", () => {
    const { state, reloadOnce } = setup()
    expect(reloadOnce()).toBe(true)
    state.now += 20_000
    expect(reloadOnce()).toBe(false)
    expect(state.reloads).toBe(1)
  })

  test("the next deploy, later that day, works again", () => {
    const { state, reloadOnce } = setup()
    reloadOnce()
    state.now += 6 * 60_000
    expect(reloadOnce()).toBe(true)
    expect(state.reloads).toBe(2)
  })

  test("never while offline, and never without a memory of the last time", () => {
    const offline = setup({ online: () => false })
    expect(offline.reloadOnce()).toBe(false)
    const blocked = setup({
      storage: () => {
        throw new Error("denied")
      },
    })
    expect(blocked.reloadOnce()).toBe(false)
    expect(offline.state.reloads + blocked.state.reloads).toBe(0)
  })
})
