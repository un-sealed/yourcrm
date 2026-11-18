import { describe, expect, test } from "bun:test"
import { choosePlacement, clampLeft, typeaheadIndex } from "./floating"

describe("ui/floating/choosePlacement", () => {
  test("opens below when it fits", () => {
    expect(choosePlacement({ top: 100, bottom: 140 }, 200, 800, 6)).toBe("bottom")
  })

  test("flips above when only the space above fits", () => {
    expect(choosePlacement({ top: 600, bottom: 640 }, 300, 800, 6)).toBe("top")
  })

  test("stays below when neither side fits but below is roomier", () => {
    expect(choosePlacement({ top: 200, bottom: 240 }, 900, 800, 6)).toBe("bottom")
  })
})

describe("ui/floating/clampLeft", () => {
  test("aligns to the anchor's start or end edge", () => {
    expect(clampLeft({ left: 100, right: 300 }, 150, 1000, "start")).toBe(100)
    expect(clampLeft({ left: 100, right: 300 }, 150, 1000, "end")).toBe(150)
  })

  test("never leaves the viewport", () => {
    expect(clampLeft({ left: 900, right: 990 }, 200, 1000, "start")).toBe(792)
    expect(clampLeft({ left: 0, right: 40 }, 200, 1000, "end")).toBe(8)
  })
})

describe("ui/floating/typeaheadIndex", () => {
  const labels = ["Apple", "Banana", "Blueberry", "Cherry"]

  test("finds the next match after the current item, wrapping", () => {
    expect(typeaheadIndex(labels, "b", 0)).toBe(1)
    expect(typeaheadIndex(labels, "b", 1)).toBe(2)
    expect(typeaheadIndex(labels, "b", 2)).toBe(1)
  })

  test("matches multi-letter prefixes and reports misses", () => {
    expect(typeaheadIndex(labels, "blu", 0)).toBe(2)
    expect(typeaheadIndex(labels, "z", 0)).toBe(-1)
    expect(typeaheadIndex(labels, "", 0)).toBe(-1)
  })
})
