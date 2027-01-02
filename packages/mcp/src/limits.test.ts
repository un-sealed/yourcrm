import { describe, expect, test } from "bun:test"
import { auditedArguments, isNestedTooDeep, limitResult, MCP_RESULT_MAX_CHARS } from "./limits"

describe("mcp/limits", () => {
  test("a short answer stays as it is", () => {
    const result = { objectType: "deal", rows: [{ id: "1", at: new Date(0) }], rowCount: 1 }
    expect(limitResult(result)).toEqual(result)
    expect(limitResult({ pong: true })).toEqual({ pong: true })
  })

  test("a long answer keeps whole rows, fits, and says what is missing", () => {
    const rows = Array.from({ length: 100 }, (_, n) => ({
      id: String(n),
      notes: "x".repeat(1_500),
    }))
    const limited = limitResult({ rows, rowCount: 100, truncated: false }) as {
      rows: { id: string; notes: string }[]
      rowCount: number
      truncated: boolean
      note: string
    }
    expect(JSON.stringify(limited.rows).length).toBeLessThanOrEqual(MCP_RESULT_MAX_CHARS)
    expect(limited.rows.length).toBeGreaterThan(30)
    expect(limited.rows.at(-1)?.notes).toHaveLength(1_500)
    expect(limited.rowCount).toBe(limited.rows.length)
    expect(limited.truncated).toBe(true)
    expect(limited.note).toContain(`first ${String(limited.rows.length)} of 100`)
  })

  test("one endless text does not push out everything else", () => {
    const limited = limitResult({ data: [{ body: "y".repeat(500_000) }, { body: "short" }] }) as {
      data: { body: string }[]
    }
    expect(limited.data).toHaveLength(2)
    expect(limited.data[0]?.body).toEndWith("… [shortened]")
  })

  test("arguments without end cost nothing, and are still on record", () => {
    const bottomless = JSON.parse(`{"values":${"[".repeat(200_000)}${"]".repeat(200_000)}}`)
    const startedAt = performance.now()
    expect(isNestedTooDeep(bottomless)).toBe(true)
    expect(auditedArguments(bottomless)).toEqual({ tooDeepToKeep: true, names: ["values"] })
    // As text they overflow the stack, which takes this process half a second.
    expect(performance.now() - startedAt).toBeLessThan(100)
    const filters = { filters: [{ field: "amount", operator: "between", value: [1, 2] }] }
    expect(isNestedTooDeep(filters)).toBe(false)
    expect(auditedArguments(filters)).toEqual(filters)
  })

  test("the audit log keeps small arguments, and the size of large ones", () => {
    expect(auditedArguments({ query: "Acme\u0000", tags: ["a\ud800"] })).toEqual({
      query: "Acme",
      tags: ["a\ufffd"],
    })
    expect(auditedArguments({ after: { notes: "z".repeat(900_000) } })).toEqual({
      tooLongToKeep: true,
      characters: 900_022,
      names: ["after"],
    })
  })
})
