import { z } from "zod"

/** A field's schema once its create-time default is taken off. */
type WithoutDefault<Field> = Field extends z.ZodDefault<infer Inner> ? Inner : Field

type PatchShape<Shape extends z.ZodRawShape> = {
  [Key in keyof Shape]: z.ZodOptional<WithoutDefault<Shape[Key]>>
}

/**
 * The PATCH version of a create schema: every field optional, and a field the
 * client left out stays left out.
 *
 * Use this instead of `.partial()` whenever the create schema has `.default()`
 * fields. Zod applies a default even inside an optional field, so `.partial()`
 * turns `PATCH { name }` into `{ name, isActive: true, ... }` and silently
 * resets columns nobody asked to change.
 *
 * Call it before `.refine()`: zod refuses to rebuild an object that already
 * carries rules. Write `.default()` last on a field, or this throws on load.
 */
export function patchSchema<Shape extends z.ZodRawShape, Config extends z.core.$ZodObjectConfig>(
  schema: z.ZodObject<Shape, Config>,
): z.ZodObject<PatchShape<Shape>, Config> {
  const shape: Record<string, z.ZodOptional> = {}
  for (const [key, field] of Object.entries(schema.shape)) {
    const patch = z.optional(field instanceof z.ZodDefault ? field.unwrap() : field)
    // `.default(1).nullable()` hides the default one level down, where it still applies.
    if (patch.safeParse(undefined).data !== undefined) {
      throw new Error(`patchSchema: "${key}" fills itself in when left out; put .default() last`)
    }
    shape[key] = patch
  }
  // `extend` keeps the object's strictness; only the field schemas change.
  return schema.extend(shape) as unknown as z.ZodObject<PatchShape<Shape>, Config>
}
