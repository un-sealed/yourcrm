import { describe, expect, test } from "bun:test"
import { countConditions } from "./filter-count"

describe("filter-count", () => {
  test("counts conditions through nested groups", () => {
    expect(countConditions({ type: "group", id: "r", combinator: "and", children: [] })).toBe(0)
    expect(
      countConditions({
        type: "group",
        id: "r",
        combinator: "and",
        children: [
          { type: "condition", id: "a", field: "x", operator: "eq", value: 1 },
          {
            type: "group",
            id: "g",
            combinator: "or",
            children: [
              { type: "condition", id: "b", field: "y", operator: "eq", value: 2 },
              { type: "condition", id: "c", field: "z", operator: "eq", value: 3 },
            ],
          },
        ],
      }),
    ).toBe(3)
  })
})
