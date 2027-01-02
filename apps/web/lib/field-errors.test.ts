import { describe, expect, test } from "bun:test"
import { ApiError } from "./api-client"
import { fieldErrorOf } from "./field-errors"

const refused = (details: unknown) => new ApiError("CONFLICT", "Taken", 409, undefined, details)

describe("fieldErrorOf", () => {
  test("finds the first message about the field", () => {
    const err = refused({ fieldErrors: { slug: ["Already in use.", "second"] }, formErrors: [] })
    expect(fieldErrorOf(err, "slug")).toBe("Already in use.")
    expect(fieldErrorOf(err, "title")).toBeUndefined()
  })

  test("has nothing to say about other errors", () => {
    for (const err of [
      new Error("offline"),
      null,
      refused(undefined),
      refused(null),
      refused("x"),
    ]) {
      expect(fieldErrorOf(err, "slug")).toBeUndefined()
    }
  })
})
