import type { FilterCondition, FilterFieldDef, FilterNode, FilterTree } from "@unsealed-crm/ui"

export const FILE_FILTER_FIELDS: FilterFieldDef[] = [
  { name: "fileName", label: "File name", type: "text" },
  {
    name: "mimeType",
    label: "Type",
    type: "select",
    options: [
      { value: "image/*", label: "Image" },
      { value: "application/pdf", label: "PDF" },
      {
        value: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        label: "Word document",
      },
      {
        value: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        label: "Excel sheet",
      },
      { value: "text/csv", label: "CSV table" },
      { value: "audio/*", label: "Audio" },
      { value: "video/*", label: "Video" },
    ],
  },
  {
    name: "subjectType",
    label: "Attached to",
    type: "select",
    options: [
      { value: "person", label: "Person" },
      { value: "company", label: "Company" },
      { value: "deal", label: "Deal" },
      { value: "ticket", label: "Ticket" },
    ],
  },
]

const SUBJECT_TYPES = new Set(["person", "company", "deal", "ticket"])

export type FilesListParams = {
  query?: string
  mimeType?: string
  subjectType?: string
}

/**
 * Map a UI `FilterTree` onto what the list endpoint understands: a part of
 * the name, one type (`image/*` for all images) and one kind of record.
 * Anything else is ignored, so that saved views keep working.
 */
export function treeToFilesParams(tree: FilterTree): FilesListParams {
  const params: FilesListParams = {}
  const visit = (node: FilterNode): void => {
    if (node.type === "group") {
      for (const child of node.children) visit(child)
      return
    }
    const leaf = node as FilterCondition
    const value = Array.isArray(leaf.value) ? leaf.value[0] : leaf.value
    if (typeof value !== "string" || value.trim() === "") return
    const exactly = leaf.operator === "eq" || leaf.operator === "in"
    if (leaf.field === "subjectType") {
      if (exactly && SUBJECT_TYPES.has(value)) params.subjectType = value
      return
    }
    if (leaf.field === "mimeType") {
      if (exactly && value.includes("/")) params.mimeType = value
      return
    }
    if (leaf.field === "fileName" && (leaf.operator === "contains" || leaf.operator === "eq")) {
      params.query = params.query === undefined ? value : `${params.query} ${value}`
    }
  }
  visit(tree)
  return params
}
