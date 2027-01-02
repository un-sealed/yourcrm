import { encodeFilterTree, type FilterTree } from "@unsealed-crm/ui"

/**
 * The address of a list page with its filter and search text in it, so that
 * the view survives a reload and can be shared as a link.
 */
export function listAddress(href: string, tree: FilterTree, search: string): string {
  const url = new URL(href)
  // An empty filter says nothing. Written anyway, it put a hundred characters
  // into the address of every list and changed links right after opening them.
  if (tree.children.length > 0) url.searchParams.set("filter", encodeFilterTree(tree))
  else url.searchParams.delete("filter")

  const text = search.trim()
  if (text === "") url.searchParams.delete("q")
  else url.searchParams.set("q", text)
  return url.toString()
}
