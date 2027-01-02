import { describe, expect, test } from "bun:test"
import {
  RECENTS_LIMIT,
  displayNameOf,
  pushRecent,
  recordFromPath,
  type RecentRecord,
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
