import { describe, expect, test } from "bun:test"
import type { FilterTree } from "@unsealed-crm/ui"
import { treeToFilesParams } from "./filters"

const tree = (...conditions: [field: string, operator: string, value: unknown][]) =>
  ({
    type: "group",
    combinator: "and",
    children: conditions.map(([field, operator, value]) => ({
      type: "condition",
      field,
      operator,
      value,
    })),
  }) as unknown as FilterTree

describe("web/files filters", () => {
  test("names, types and kinds of records reach the list", () => {
    expect(
      treeToFilesParams(
        tree(
          ["fileName", "contains", "offer"],
          ["mimeType", "eq", "image/*"],
          ["subjectType", "eq", "ticket"],
        ),
      ),
    ).toEqual({ query: "offer", mimeType: "image/*", subjectType: "ticket" })
  })

  test("the first choice counts where several are possible", () => {
    expect(treeToFilesParams(tree(["subjectType", "in", ["deal", "person"]]))).toEqual({
      subjectType: "deal",
    })
  })

  test("what the list cannot do is left out instead of failing", () => {
    expect(
      treeToFilesParams(
        tree(
          ["subjectType", "eq", "invoice"],
          ["mimeType", "contains", "pdf"],
          ["fileName", "contains", "  "],
          ["createdAt", "eq", "2026-01-01"],
        ),
      ),
    ).toEqual({})
  })
})
