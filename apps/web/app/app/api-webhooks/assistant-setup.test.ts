import { describe, expect, test } from "bun:test"
import {
  assistantAccessChoices,
  assistantAddress,
  KEY_PLACEHOLDER,
  setupExamples,
} from "./assistant-setup"

const ADDRESS = "https://crm.example.com/mcp"
const KEY = "ucrm_sk_abc-DEF_123"

describe("web/api-webhooks/assistant-setup", () => {
  test("the address is the page's own, unless the API has one", () => {
    expect(assistantAddress("", "https://crm.example.com")).toBe(ADDRESS)
    expect(assistantAddress("https://api.example.com", "https://crm.example.com")).toBe(
      "https://api.example.com/mcp",
    )
  })

  test("a key that sees everything is offered where members see only their own records", () => {
    expect(assistantAccessChoices("own").map((choice) => choice.role)).toEqual([
      "viewer",
      "member",
      "admin",
    ])
    // There a member's key sees everything already.
    expect(assistantAccessChoices("workspace").map((choice) => choice.role)).toEqual([
      "viewer",
      "member",
    ])
  })

  test("every choice that can suggest changes says that a person decides", () => {
    for (const visibility of ["own", "workspace"] as const) {
      for (const choice of assistantAccessChoices(visibility)) {
        expect(choice.description).toContain(
          choice.role === "viewer" ? "Cannot suggest changes" : "until a person approves it",
        )
      }
    }
  })

  test("every example carries the address and the key, and a placeholder before there is one", () => {
    for (const example of setupExamples(ADDRESS, KEY)) {
      expect(example.code).toContain(ADDRESS)
      expect(example.code).toContain(`Bearer ${KEY}`)
      expect(example.code).not.toContain(KEY_PLACEHOLDER)
    }
    for (const example of setupExamples(ADDRESS, null)) {
      expect(example.code).toContain(`Bearer ${KEY_PLACEHOLDER}`)
    }
  })

  test("each program gets the format it reads", () => {
    const code = new Map(setupExamples(ADDRESS, KEY).map((example) => [example.id, example.code]))
    const headers = { Authorization: `Bearer ${KEY}` }
    expect(code.get("claude-code")).toBe(
      `claude mcp add --scope user --transport http unsealed-crm ${ADDRESS} --header "Authorization: Bearer ${KEY}"`,
    )
    expect(JSON.parse(code.get("cursor")!)).toEqual({
      mcpServers: { "unsealed-crm": { url: ADDRESS, headers } },
    })
    expect(JSON.parse(code.get("vscode")!)).toEqual({
      servers: { "unsealed-crm": { type: "http", url: ADDRESS, headers } },
    })
  })
})
