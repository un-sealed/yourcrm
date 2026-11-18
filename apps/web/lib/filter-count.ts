import type { FilterNode } from "@unsealed-crm/ui"

/** Number of conditions anywhere in a filter tree (drives the Filters toggle badge). */
export function countConditions(node: FilterNode): number {
  if (node.type === "condition") return 1
  return node.children.reduce((sum, child) => sum + countConditions(child), 0)
}
