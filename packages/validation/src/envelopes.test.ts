import { describe, expect, test } from "bun:test"
import {
  errorEnvelope,
  paginatedEnvelopeSchema,
  paginationQuerySchema,
  validationDetails,
} from "./envelopes"
import { z } from "zod"

describe("validation/envelopes", () => {
  test("pagination query defaults", () => {
    expect(paginationQuerySchema.parse({}).limit).toBe(25)
  })

  test("paginated envelope validates", () => {
    const schema = paginatedEnvelopeSchema(z.object({ id: z.string() }))
    const parsed = schema.parse({
      data: [{ id: "1" }],
      pagination: { nextCursor: null, limit: 25 },
    })
    expect(parsed.data).toHaveLength(1)
  })

  test("error envelope builder", () => {
    expect(errorEnvelope("NOT_FOUND", "missing", "req-1").error.code).toBe("NOT_FOUND")
  })

  test("validation details keep the { formErrors, fieldErrors } shape clients read", () => {
    const schema = z
      .object({
        name: z.string().min(1, "Name is required"),
        address: z.object({ zip: z.string() }),
      })
      .strict()
    const result = schema.safeParse({ name: "", address: { zip: 1 }, extra: true })
    const details = validationDetails(result.error!)

    expect(Object.keys(details).sort()).toEqual(["fieldErrors", "formErrors"])
    // A nested problem is listed under its top-level field.
    expect(Object.keys(details.fieldErrors).sort()).toEqual(["address", "name"])
    expect(details.fieldErrors.name).toEqual(["Name is required"])
    expect(details.formErrors).toHaveLength(1)
    expect(details.formErrors[0]).toContain("extra")
  })

  test("a body that is not an object at all is a form error", () => {
    const result = z.object({ name: z.string() }).safeParse("nope")
    expect(validationDetails(result.error!)).toMatchObject({ fieldErrors: {} })
    expect(validationDetails(result.error!).formErrors).toHaveLength(1)
  })
})
