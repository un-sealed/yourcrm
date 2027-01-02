import { describe, expect, test } from "bun:test"
import { readSettings } from "./settings"

const KEY = "ucrm_sk_abc"
const read = (url?: string, key: string | undefined = KEY) =>
  readSettings({ UNSEALED_CRM_URL: url, UNSEALED_CRM_API_KEY: key })

describe("mcp-stdio/settings", () => {
  test("takes the MCP address, or the address people open in the browser", () => {
    expect(read("https://crm.example.com/mcp").endpoint.href).toBe("https://crm.example.com/mcp")
    expect(read(" https://crm.example.com ").endpoint.href).toBe("https://crm.example.com/mcp")
    expect(read("http://localhost:3000").endpoint.href).toBe("http://localhost:3000/mcp")
  })

  test("names everything that is missing at once", () => {
    expect(() => readSettings({})).toThrow(/UNSEALED_CRM_URL is missing[\s\S]*API_KEY is missing/)
    expect(() => read("crm.example.com")).toThrow("is not an address")
    expect(() => read("ftp://crm.example.com")).toThrow("is not an address")
  })

  test("does not send the key where others can read it", () => {
    expect(() => read("http://crm.example.com/mcp")).toThrow("has to start with https")
  })

  test("a damaged key is refused without repeating it", () => {
    expect(() => read("https://crm.example.com", "ucrm_sk_a\nb")).toThrow("Copy it again")
    expect(() => read("https://crm.example.com", "ucrm_sk_a\nb")).not.toThrow("ucrm_sk_a")
  })
})
