import { describe, expect, test } from "bun:test"
import { currentZoneName, listTimezones, timezoneOptions, utcOffsetLabel } from "./timezones"

describe("timezones", () => {
  test("lists every IANA zone with UTC first", () => {
    const zones = listTimezones()
    expect(zones[0]).toBe("UTC")
    expect(zones).toContain("Asia/Kolkata")
    expect(zones).toContain("America/New_York")
    expect(zones.length).toBeGreaterThan(100)
  })

  test("labels show the UTC offset and read naturally", () => {
    const at = new Date("2026-01-15T12:00:00Z")
    expect(utcOffsetLabel("Asia/Kolkata", at)).toBe("UTC+05:30")
    expect(utcOffsetLabel("UTC", at)).toBe("UTC")
    const ny = timezoneOptions(null, at).find((o) => o.value === "America/New_York")
    expect(ny?.label).toBe("America/New York (UTC-05:00)")
  })

  test("an unknown current value is kept so saving never silently changes it", () => {
    const options = timezoneOptions("Legacy/Zone")
    expect(options[0]).toEqual({ value: "Legacy/Zone", label: "Legacy/Zone" })
  })

  test("old IANA names some browsers still list are offered under the current name", () => {
    expect(currentZoneName("Asia/Calcutta")).toBe("Asia/Kolkata")
    expect(currentZoneName("Europe/Kiev")).toBe("Europe/Kyiv")
    expect(currentZoneName("Europe/Paris")).toBe("Europe/Paris")
    expect(listTimezones()).not.toContain("Asia/Calcutta")
  })
})
