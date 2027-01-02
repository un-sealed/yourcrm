import { describe, expect, test } from "bun:test"
import { securityText } from "./security-txt"

describe("web/security.txt", () => {
  const now = new Date("2027-01-02T10:00:00.000Z")

  test("there is no file without an address to write to", () => {
    expect(securityText(null, "https://crm.example.com", now)).toBeNull()
    expect(securityText("", "https://crm.example.com", now)).toBeNull()
  })

  test("names the contact, the address of the file and a date within a year", () => {
    expect(securityText("security@example.com", "https://crm.example.com", now)).toBe(
      [
        "Contact: mailto:security@example.com",
        "Expires: 2027-07-01T10:00:00.000Z",
        "Preferred-Languages: en",
        "Canonical: https://crm.example.com/.well-known/security.txt",
        "",
      ].join("\n"),
    )
  })
})
