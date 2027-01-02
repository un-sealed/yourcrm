import { afterEach, describe, expect, test } from "bun:test"
import {
  RECENTS_LIMIT,
  displayNameOf,
  pushRecent,
  recordFromPath,
  type RecentRecord,
  useRecents,
} from "./recents"

const ID = "c0000002-0000-4000-8000-000000010123"

describe("recents/recordFromPath", () => {
  test("detail pages of tracked modules are records", () => {
    expect(recordFromPath(`/app/people/${ID}`)).toEqual({
      kind: "person",
      id: ID,
      href: `/app/people/${ID}`,
      apiPath: `/api/v1/people/${ID}`,
    })
    expect(recordFromPath(`/app/deals/${ID}`)?.kind).toBe("deal")
  })

  test("create pages, lists, sub-pages and untracked modules are not", () => {
    expect(recordFromPath("/app/people/new")).toBeNull()
    expect(recordFromPath("/app/people")).toBeNull()
    expect(recordFromPath(`/app/people/${ID}/edit`)).toBeNull()
    expect(recordFromPath(`/app/quotes/${ID}`)).toBeNull()
  })
})

describe("recents/displayNameOf", () => {
  test("prefers name, falls back to first + last", () => {
    expect(displayNameOf({ name: " Meridian Financial " })).toBe("Meridian Financial")
    expect(displayNameOf({ firstName: "Amara", lastName: "Nwosu" })).toBe("Amara Nwosu")
    expect(displayNameOf({ firstName: "Amara", lastName: null })).toBe("Amara")
    expect(displayNameOf({})).toBeNull()
  })
})

describe("recents/pushRecent", () => {
  const entry = (id: string): RecentRecord => ({
    kind: "person",
    id,
    name: id,
    href: `/app/people/${id}`,
    visitedAt: 0,
  })

  test("revisiting moves a record to the front without duplicating it", () => {
    const list = pushRecent(pushRecent(pushRecent([], entry("a")), entry("b")), entry("a"))
    expect(list.map((r) => r.id)).toEqual(["a", "b"])
  })

  test("is capped", () => {
    let list: RecentRecord[] = []
    for (let i = 0; i < RECENTS_LIMIT + 3; i++) list = pushRecent(list, entry(String(i)))
    expect(list).toHaveLength(RECENTS_LIMIT)
    expect(list[0]?.id).toBe(String(RECENTS_LIMIT + 2))
  })
})

describe("recents/store", () => {
  const realWindow = globalThis.window
  afterEach(() => {
    Object.defineProperty(globalThis, "window", { value: realWindow, configurable: true })
  })

  test("each person has a list per workspace", () => {
    const saved = new Map<string, string>([["unsealed-crm.recents.v1", "[]"]])
    const localStorage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    }
    Object.defineProperty(globalThis, "window", { value: { localStorage }, configurable: true })
    const names = () => useRecents.getState().items.map((item) => item.name)
    const { add, hydrate } = useRecents.getState()
    const open = (name: string) =>
      add({ kind: "deal", id: name, name, href: `/app/deals/${name}`, visitedAt: 1 })

    // Opened while it is not known yet who is signed in.
    open("first")
    expect(saved.size).toBe(1)
    hydrate({ userId: "u1", workspaceId: "w1" })
    open("second")
    expect(names()).toEqual(["second", "first"])
    expect([...saved.keys()]).toEqual(["unsealed-crm.recents.v2:w1:u1"])

    // The page is loaded afresh in another workspace.
    useRecents.setState({ items: [], key: null })
    hydrate({ userId: "u1", workspaceId: "w2" })
    expect(names()).toEqual([])
    useRecents.setState({ items: [], key: null })
    hydrate({ userId: "u1", workspaceId: "w1" })
    expect(names()).toEqual(["second", "first"])
  })
})
