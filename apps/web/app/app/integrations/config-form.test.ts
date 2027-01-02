import { describe, expect, test } from "bun:test"
import {
  changedFields,
  configFromValues,
  hasStoredSecret,
  initialConfigValues,
  secretNeededBecause,
} from "./config-form"
import type { IntegrationConfigField } from "./types"

const FIELDS: IntegrationConfigField[] = [
  { name: "host", label: "Mail server", kind: "text", required: true, bindsSecret: true },
  { name: "port", label: "Port", kind: "number", required: false, defaultValue: 587 },
  { name: "fromName", label: "Sender name", kind: "text", required: false },
  { name: "domains", label: "Allowed domains", kind: "list", required: false },
]

describe("initialConfigValues", () => {
  test("a new connection starts with the defaults", () => {
    expect(initialConfigValues(FIELDS, null)).toEqual({
      host: "",
      port: "587",
      fromName: "",
      domains: "",
    })
  })

  test("an existing one shows what is stored, not the defaults", () => {
    const stored = { host: "smtp.example.com", domains: ["a.example", "b.example"] }
    expect(initialConfigValues(FIELDS, stored)).toEqual({
      host: "smtp.example.com",
      port: "",
      fromName: "",
      domains: "a.example\nb.example",
    })
  })
})

describe("configFromValues", () => {
  test("turns text into numbers and lists, and leaves empty fields out", () => {
    const values = {
      host: "  smtp.example.com ",
      port: "465",
      fromName: " ",
      domains: "a.example, b.example\n\nc.example",
    }
    expect(configFromValues(FIELDS, values)).toEqual({
      host: "smtp.example.com",
      port: 465,
      domains: ["a.example", "b.example", "c.example"],
    })
  })

  test("emptying a field removes the stored setting; unknown settings are kept", () => {
    const stored = { host: "old.example", fromName: "Ada", legacy: true }
    const values = { host: "new.example", port: "", fromName: "", domains: "" }
    expect(configFromValues(FIELDS, values, stored)).toEqual({ host: "new.example", legacy: true })
  })
})

describe("secretNeededBecause", () => {
  const worked = { connectedAt: "2027-01-02T10:00:00.000Z" }
  const before = { host: "a.example", port: "587", fromName: "Ada", domains: "" }

  test("names the settings that decide where the secret goes", () => {
    const changed = changedFields(FIELDS, before, { ...before, host: "b.example" })
    expect(secretNeededBecause(worked, changed)).toBe(
      "Needed again because you changed: Mail server.",
    )
  })

  test("other changes keep the secret, and white space is no change", () => {
    const changed = changedFields(FIELDS, before, { ...before, fromName: "Bo", host: "a.example " })
    expect(changed.map((field) => field.name)).toEqual(["fromName"])
    expect(secretNeededBecause(worked, changed)).toBeNull()
  })

  test("a connection that never worked has no secret that could be kept", () => {
    // Saved without one, it would say "saved" and stay broken.
    expect(secretNeededBecause({ connectedAt: null }, [])).toContain("Enter it again")
    expect(hasStoredSecret({ connectedAt: null })).toBe(false)
    expect(hasStoredSecret(worked)).toBe(true)
  })
})
