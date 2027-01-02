import { describe, expect, test } from "bun:test"
import { decodeFilterTree, emptyFilterTree, type FilterTree } from "@unsealed-crm/ui"
import { listAddress } from "./list-address"

const PAGE = "https://crm.example.com/app/people"

describe("listAddress", () => {
  test("a list without a filter keeps its plain address", () => {
    expect(listAddress(PAGE, emptyFilterTree(), "")).toBe(PAGE)
    expect(listAddress(`${PAGE}?q=ada`, emptyFilterTree(), "ada")).toBe(`${PAGE}?q=ada`)
  })

  test("a filter is written and can be read back", () => {
    const tree: FilterTree = {
      ...emptyFilterTree("root"),
      children: [emptyFilterTree("inner")],
    }
    const url = new URL(listAddress(PAGE, tree, ""))
    expect(decodeFilterTree(url.searchParams.get("filter") ?? "")).toEqual(tree)
  })

  test("removing the last condition and the search text cleans the address up again", () => {
    expect(listAddress(`${PAGE}?filter=abc&q=ada&tab=mine`, emptyFilterTree(), "  ")).toBe(
      `${PAGE}?tab=mine`,
    )
  })
})
