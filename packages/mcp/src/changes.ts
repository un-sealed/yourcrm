import { createPersonSchema, updatePersonSchema } from "@unsealed-crm/crm/src/people"
import { McpCallError } from "./errors"

/**
 * The rules a proposed change must already meet.
 *
 * They are the schemas the record's own service applies after the approval.
 * Checking them here as well means a wrong field name comes back to the
 * assistant, which can correct it, and not to the person who approved it and
 * then sees it fail.
 */
const RULES: Record<string, { create: ChangeSchema; update: ChangeSchema }> = {
  person: { create: createPersonSchema, update: updatePersonSchema },
}

type ChangeSchema = typeof createPersonSchema | typeof updatePersonSchema

export function assertChangeFits(
  objectType: string,
  action: "create" | "update",
  values: Record<string, unknown>,
): void {
  const schema = RULES[objectType]?.[action]
  if (!schema) return
  const allowed = Object.keys(schema.shape)
  const unknown = Object.keys(values).filter((name) => !allowed.includes(name))
  // The service would drop these without a word.
  if (unknown.length > 0) {
    throw new McpCallError(
      "BAD_REQUEST",
      `A ${objectType} has no field ${unknown
        .slice(0, 5)
        .map((name) => `"${name.slice(0, 64)}"`)
        .join(", ")} to ${action}. Possible fields: ${allowed.join(", ")}.`,
    )
  }
  schema.parse(values)
}

/** The fields an assistant may use, for the descriptions of the propose tools. */
export function changeableFields(objectType: string, action: "create" | "update"): string[] {
  return Object.keys(RULES[objectType]?.[action].shape ?? {})
}
