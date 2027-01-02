import { z } from "zod"

type JsonSchema = Record<string, unknown>

/**
 * JSON Schema of a request shape for `/openapi.json`, from zod's own converter.
 *
 * The input side is what a client sends, so a field with a default is not
 * required. A type JSON has no word for (a date, a custom check) degrades to
 * `{}` rather than failing the document build.
 */
export function zodToJsonSchema(schema: z.ZodType): JsonSchema {
  const root: JsonSchema = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
    override: ({ jsonSchema }) => dropZodInternals(jsonSchema),
  })
  const definitions: JsonSchema = { ...(root.$defs as JsonSchema | undefined), "#": root }
  // `$schema` and `$defs` belong to a standalone file, not to a schema inside the document.
  delete root.$schema
  delete root.$defs
  return embed(root, definitions, ["#"]) as JsonSchema
}

/**
 * Leave out what only describes zod's implementation: the range `.int()` can
 * hold in JavaScript, and the regex behind a format the schema already names.
 */
function dropZodInternals(node: z.core.JSONSchema.BaseSchema): void {
  if (node.minimum === Number.MIN_SAFE_INTEGER) delete node.minimum
  if (node.maximum === Number.MAX_SAFE_INTEGER) delete node.maximum
  if (node.format !== undefined) delete node.pattern
}

/**
 * Make a standalone schema fit inside the OpenAPI document.
 *
 * `#/$defs/...` would resolve against the whole document there, so references
 * are written out in place; where a recursive schema (nested filter groups)
 * refers back to itself, the inner level is left open. Nullable fields and
 * unions always read `anyOf`, whichever of zod's two spellings they came in.
 */
function embed(node: unknown, definitions: JsonSchema, open: readonly string[]): unknown {
  if (Array.isArray(node)) return node.map((item) => embed(item, definitions, open))
  if (typeof node !== "object" || node === null) return node

  const { $ref, ...rest } = node as JsonSchema
  if (typeof $ref === "string") {
    const name = $ref.replace("#/$defs/", "")
    if (open.includes(name)) return {}
    return embed({ ...(definitions[name] as JsonSchema), ...rest }, definitions, [...open, name])
  }
  const out: JsonSchema = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" && Array.isArray(value)) out.anyOf = value.map((type) => ({ type }))
    else out[key] = embed(value, definitions, open)
  }
  return out
}
