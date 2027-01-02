import { describe, expect, test } from "bun:test"
import {
  formatEventDateTime,
  formatEventTime,
  fromWorkspaceLocalParts,
  localCalendarDateKey,
  toWorkspaceLocalParts,
} from "./local-time"

describe("calendar/local-time", () => {
  test("UTC timezone is the identity transform", () => {
    const parts = toWorkspaceLocalParts("2026-06-15T02:30:00.000Z", "UTC")
    expect(parts).toEqual({
      year: 2026,
      month: 6,
      day: 15,
      hour: 2,
      minute: 30,
      isoDate: "2026-06-15",
    })
  })

  // The classic calendar bug: a UTC-stored instant must roll back onto the
  // *previous* local calendar day for a workspace west of UTC.
  test("a UTC-stored event renders on the correct local day for a non-UTC workspace timezone", () => {
    const parts = toWorkspaceLocalParts("2026-06-15T02:30:00.000Z", "America/New_York")
    expect(parts.isoDate).toBe("2026-06-14")
    expect(parts.hour).toBe(22)
    expect(parts.minute).toBe(30)
  })

  test("localCalendarDateKey groups events by workspace-local day", () => {
    expect(localCalendarDateKey("2026-06-15T02:30:00.000Z", "America/New_York")).toBe("2026-06-14")
    expect(localCalendarDateKey("2026-06-15T02:30:00.000Z", "UTC")).toBe("2026-06-15")
  })

  test("formatEventDateTime and formatEventTime format the local wall clock", () => {
    const isoUtc = "2026-06-15T02:30:00.000Z"
    expect(formatEventDateTime(isoUtc, "America/New_York")).toBe("2026-06-14 22:30")
    expect(formatEventTime(isoUtc, "America/New_York")).toBe("22:30")
  })

  test("fromWorkspaceLocalParts is the exact inverse of toWorkspaceLocalParts", () => {
    const utc = fromWorkspaceLocalParts(
      { year: 2026, month: 6, day: 14, hour: 22, minute: 30 },
      "America/New_York",
    )
    expect(utc.toISOString()).toBe("2026-06-15T02:30:00.000Z")
  })

  test("throws on an invalid instant", () => {
    expect(() => toWorkspaceLocalParts("not-a-date", "UTC")).toThrow()
  })

  describe("around a clock change", () => {
    const utcOf = (timeZone: string, text: string) => {
      const [date = "", time = ""] = text.split(" ")
      const [year = 0, month = 0, day = 0] = date.split("-").map(Number)
      const [hour = 0, minute = 0] = time.split(":").map(Number)
      return fromWorkspaceLocalParts({ year, month, day, hour, minute }, timeZone).toISOString()
    }

    test("every other time of that day is exact", () => {
      // Measuring the offset once gave 15:00 for the first and 07:00 for the second.
      expect(utcOf("America/Los_Angeles", "2026-11-01 08:00")).toBe("2026-11-01T16:00:00.000Z")
      expect(utcOf("America/New_York", "2026-11-01 03:00")).toBe("2026-11-01T08:00:00.000Z")
      expect(utcOf("America/Los_Angeles", "2026-03-08 09:00")).toBe("2026-03-08T16:00:00.000Z")
      expect(utcOf("Australia/Sydney", "2026-10-03 23:00")).toBe("2026-10-03T13:00:00.000Z")
      expect(utcOf("Europe/Berlin", "2026-03-29 09:00")).toBe("2026-03-29T07:00:00.000Z")
    })

    test("a time that happens twice means the first one", () => {
      expect(utcOf("America/New_York", "2026-11-01 01:30")).toBe("2026-11-01T05:30:00.000Z")
    })

    test("a time that is skipped moves on by the skipped hour", () => {
      expect(utcOf("America/New_York", "2026-03-08 02:30")).toBe("2026-03-08T07:30:00.000Z")
      // Midnight itself can be the skipped hour.
      expect(utcOf("Africa/Cairo", "2026-04-24 00:00")).toBe("2026-04-23T22:00:00.000Z")
    })
  })
})
