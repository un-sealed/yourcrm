import { describe, expect, test } from "bun:test"
import { Glob } from "bun"
import { z } from "zod"

/**
 * A PATCH writes what the client named and nothing else. `.partial()` breaks
 * that on a schema with `.default()` fields: zod 4 applies a default even
 * inside an optional field, so renaming a product would also switch it back to
 * active. `patchSchema()` is the way out, and nothing else fails when it is
 * forgotten, so this reads every schema the package exports.
 */
function filledWhenLeftOut(schema: z.ZodType): string[] {
  const fields: string[] = []
  z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
    // Called once for every schema nested anywhere inside this one.
    override: ({ zodSchema, path }) => {
      if (zodSchema instanceof z.ZodOptional && zodSchema.safeParse(undefined).data !== undefined) {
        fields.push(path.filter((part) => part !== "properties").join("."))
      }
    },
  })
  return fields
}

describe("crm/patch schemas", () => {
  test("no optional field fills itself in when the client leaves it out", async () => {
    const checked: string[] = []
    const resets: string[] = []
    for (const file of new Glob("*/**/*.ts").scanSync(import.meta.dir)) {
      if (file.endsWith(".test.ts") || file.endsWith("/index.ts")) continue
      const exported = (await import(`./${file}`)) as Record<string, unknown>
      for (const [name, value] of Object.entries(exported)) {
        if (!(value instanceof z.ZodType)) continue
        checked.push(name)
        resets.push(...filledWhenLeftOut(value).map((field) => `${file} ${name}: ${field}`))
      }
    }
    expect(checked).toContain("updateProductSchema")
    expect(checked).toContain("updateStageSchema")
    expect(resets).toEqual([])
  })

  test("a .partial() over defaults is what it catches, nested or not", () => {
    const create = z.object({ name: z.string(), isActive: z.boolean().default(true) })
    expect(filledWhenLeftOut(create)).toEqual([])
    expect(filledWhenLeftOut(create.partial())).toEqual(["isActive"])
    expect(filledWhenLeftOut(z.object({ product: create.partial() }))).toEqual(["product.isActive"])
  })
})
