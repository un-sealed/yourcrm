import { describe, expect, test } from "bun:test"
import { readSavedViews, viewsKey } from "./saved-views"

const KEY = "unsealed-crm.deals.views"
const ADA = { userId: "ada", workspaceId: "acme" }
const VIEW = { id: "v1", name: "Big ones" }

function storageWith(entries: Record<string, string>) {
  const saved = new Map(Object.entries(entries))
  return {
    saved,
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  }
}

describe("web/saved views", () => {
  test("belong to one person in one workspace", () => {
    const storage = storageWith({ [viewsKey(KEY, ADA)]: JSON.stringify([VIEW]) })
    expect(readSavedViews(storage, KEY, ADA)).toEqual([VIEW])
    expect(readSavedViews(storage, KEY, { ...ADA, workspaceId: "beta" })).toEqual([])
    expect(readSavedViews(storage, KEY, { ...ADA, userId: "bob" })).toEqual([])
  })

  test("views from before that are kept once, by whoever comes first", () => {
    const storage = storageWith({ [KEY]: JSON.stringify([VIEW]) })
    expect(readSavedViews(storage, KEY, ADA)).toEqual([VIEW])
    expect([...storage.saved.keys()]).toEqual([viewsKey(KEY, ADA)])
    expect(readSavedViews(storage, KEY, { ...ADA, workspaceId: "beta" })).toEqual([])
    expect(readSavedViews(storage, KEY, ADA)).toEqual([VIEW])
  })

  test("broken or blocked storage means no views", () => {
    expect(readSavedViews(storageWith({ [viewsKey(KEY, ADA)]: "{nope" }), KEY, ADA)).toEqual([])
    expect(readSavedViews(storageWith({ [viewsKey(KEY, ADA)]: '[1,{"x":1}]' }), KEY, ADA)).toEqual(
      [],
    )
    const blocked = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    }
    expect(readSavedViews(blocked, KEY, ADA)).toEqual([])
  })
})
