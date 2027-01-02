import { createPersonSchema, updatePersonSchema } from "@unsealed-crm/crm/src/people"
import type { ServiceContext } from "@unsealed-crm/validation"
import { McpCallError } from "./errors"
import { requireVisible } from "./records"
import type { McpRuntime } from "./runtime"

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

/** Fields that hold the id of something else, whatever kind of record they are on. */
const REFERENCES: Record<string, "company" | "member"> = {
  companyId: "company",
  ownerId: "member",
  assigneeId: "member",
}

/**
 * Refuses ids that lead nowhere. The services store what they are given, and the
 * person who approves sees an id and cannot tell. Assistants do get this wrong:
 * they write the company's name.
 */
export async function requireReferences(
  runtime: Pick<McpRuntime, "isMember" | "reports">,
  ctx: ServiceContext,
  values: Record<string, unknown>,
): Promise<void> {
  for (const [name, kind] of Object.entries(REFERENCES)) {
    const id = values[name]
    // Empty is fine: nobody's, or without a company.
    if (typeof id !== "string") continue
    if (kind === "company") await requireVisible(runtime.reports, ctx, kind, id)
    else if (!(await runtime.isMember(ctx.workspaceId, id))) {
      throw new McpCallError("NOT_FOUND", `Nobody in this workspace has the id given as ${name}.`)
    }
  }
}

/** The fields an assistant may use, for the descriptions of the propose tools. */
export function changeableFields(objectType: string, action: "create" | "update"): string[] {
  return Object.keys(RULES[objectType]?.[action].shape ?? {})
}
