import { describe, expect, test } from "bun:test"
import { RefusedError } from "@unsealed-crm/validation"
import { DrizzleQueryError } from "drizzle-orm"
import { Hono } from "hono"
import { internalError } from "./errors"

/** What a caller gets when a route lets this error through. */
async function answerTo(err: Error) {
  const app = new Hono().get("/", () => {
    throw err
  })
  app.onError((thrown, c) => internalError(c, thrown))
  const res = await app.request("/")
  const { error } = (await res.json()) as {
    error: { code: string; message: string; details?: unknown }
  }
  return { status: res.status, ...error }
}

/** A database error the way it arrives: the driver's, wrapped by drizzle. */
function databaseError(code: string, constraint_name?: string) {
  const cause = Object.assign(new Error("secret sql"), { code, constraint_name })
  return new DrizzleQueryError("insert into secrets ...", [], cause)
}

describe("errors a route did not handle", () => {
  test("a value that is taken is a 409 on the field", async () => {
    const answer = await answerTo(databaseError("23505", "products_workspace_sku_uidx"))
    expect(answer).toEqual({
      status: 409,
      code: "CONFLICT",
      message: "A product with this SKU already exists.",
      details: {
        formErrors: [],
        fieldErrors: { sku: ["A product with this SKU already exists."] },
      },
    })
  })

  test("a refusal is a 409 in the words of the service", async () => {
    const answer = await answerTo(new RefusedError("This invoice has already been sent."))
    expect(answer).toEqual({
      status: 409,
      code: "CONFLICT",
      message: "This invoice has already been sent.",
    })
  })

  test("a collision of our own keys stays an error of ours", async () => {
    const answer = await answerTo(databaseError("23505", "workflow_runs_event_idx"))
    expect(answer.status).toBe(500)
  })

  test("a query stopped by the time limit asks to try again", async () => {
    const answer = await answerTo(databaseError("57014"))
    expect(answer.status).toBe(503)
    expect(answer.message).toBe(
      "The service is temporarily unavailable. Please try again in a moment.",
    )
  })
})
