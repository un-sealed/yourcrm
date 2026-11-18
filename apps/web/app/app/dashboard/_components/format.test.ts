import { describe, expect, test } from "bun:test"
import {
  deltaChip,
  formatMoney,
  niceCountScale,
  peakIndex,
  relativeTime,
  shortDate,
  stageLabel,
  stageTone,
} from "./format"

describe("dashboard/deltaChip", () => {
  test("null delta renders no chip (unknown is not zero)", () => {
    expect(deltaChip(null)).toBeNull()
  })

  test("zero is a flat chip, never an arrow", () => {
    expect(deltaChip(0)).toEqual({ text: "No change", direction: "flat" })
  })

  test("absolute change keeps its sign as direction, magnitude as text", () => {
    expect(deltaChip(16)).toEqual({ text: "16", direction: "up" })
    expect(deltaChip(-5)).toEqual({ text: "5", direction: "down" })
  })

  test("money deltas use the supplied formatter", () => {
    expect(deltaChip(-1200, (v) => formatMoney(v, "USD"))).toEqual({
      text: "$1,200",
      direction: "down",
    })
  })
})

describe("dashboard/niceCountScale", () => {
  test("ceiling divides into whole-number ticks", () => {
    expect(niceCountScale(4)).toEqual({ ceiling: 6, ticks: [0, 2, 4, 6] })
    expect(niceCountScale(15)).toEqual({ ceiling: 15, ticks: [0, 5, 10, 15] })
  })

  test("an all-zero series still gets a usable axis", () => {
    expect(niceCountScale(0)).toEqual({ ceiling: 3, ticks: [0, 1, 2, 3] })
  })
})

describe("dashboard/peakIndex", () => {
  test("first maximum wins", () => {
    expect(peakIndex([3, 9, 2, 9])).toBe(1)
  })

  test("all zeros highlight nothing", () => {
    expect(peakIndex([0, 0, 0])).toBe(-1)
  })
})

describe("dashboard/dates", () => {
  test("shortDate is timezone-stable", () => {
    expect(shortDate("2026-11-03")).toBe("Nov 3")
  })

  test("relativeTime buckets", () => {
    const now = new Date("2026-11-16T12:00:00Z")
    expect(relativeTime("2026-11-16T11:59:40Z", now)).toBe("just now")
    expect(relativeTime("2026-11-16T11:15:00Z", now)).toBe("45m ago")
    expect(relativeTime("2026-11-16T07:00:00Z", now)).toBe("5h ago")
    expect(relativeTime("2026-11-13T12:00:00Z", now)).toBe("3d ago")
  })
})

describe("dashboard/stages", () => {
  test("labels and outcome tones", () => {
    expect(stageLabel("closed_won")).toBe("Closed won")
    expect(stageTone("won")).toBe("good")
    expect(stageTone("lost")).toBe("bad")
    expect(stageTone("negotiation")).toBe("open")
  })
})
