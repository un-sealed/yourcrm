import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { patchSchema } from "./patch"

const create = z.object({
  name: z.string().trim().min(1),
  isActive: z.boolean().default(true),
  tags: z.array(z.string()).max(2).default([]),
  note: z.string().nullable().default(null),
})

describe("validation/patchSchema", () => {
  test("a field the client left out stays left out, default or not", () => {
    const patch = patchSchema(create)
    expect(patch.parse({ name: "Acme" })).toEqual({ name: "Acme" })
    expect(Object.keys(patch.parse({}))).toEqual([])
  })

  test("a plain .partial() would reset omitted fields, which is why this exists", () => {
    expect(create.partial().parse({ name: "Acme" })).toHaveProperty("isActive", true)
  })

  test("fields that are sent are still validated and transformed", () => {
    const patch = patchSchema(create)
    expect(patch.parse({ name: " Acme ", note: null, isActive: false })).toEqual({
      name: "Acme",
      note: null,
      isActive: false,
    })
    expect(patch.safeParse({ name: "" }).success).toBe(false)
    expect(patch.safeParse({ tags: ["a", "b", "c"] }).success).toBe(false)
  })

  test("a default it cannot take off is an error, not a silent reset", () => {
    const hidden = z.object({ size: z.number().default(1).nullable() })
    expect(() => patchSchema(hidden)).toThrow('"size" fills itself in')
  })

  test("a schema that already has rules is refused instead of losing them", () => {
    const ruled = create.refine((value) => value.name !== "x", { message: "pick another name" })
    expect(() => patchSchema(ruled)).toThrow()
  })

  test("a strict create schema gives a strict patch schema", () => {
    expect(patchSchema(create.strict()).safeParse({ surprise: 1 }).success).toBe(false)
    expect(patchSchema(create).parse({ surprise: 1 })).toEqual({})
  })
})
