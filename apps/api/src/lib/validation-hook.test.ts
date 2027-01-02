import { describe, expect, test } from "bun:test"
import { createApp } from "../app"

type ErrorBody = { error: { code: string; requestId?: string; details?: unknown } }

/** A login without a body: public, and refused by the schema. */
async function refusedLogin(requestId: string) {
  const res = await createApp().request("/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-request-id": requestId },
    body: "{}",
  })
  return { res, body: (await res.json()) as ErrorBody }
}

describe("rejectInvalid", () => {
  test("answers 400 with what is wrong per field", async () => {
    const { res, body } = await refusedLogin("trace-1")
    expect(res.status).toBe(400)
    expect(body.error.code).toBe("VALIDATION_ERROR")
    expect(body.error.details).toMatchObject({ fieldErrors: { email: expect.any(Array) } })
  })

  test("repeats an id the caller may choose", async () => {
    const { res, body } = await refusedLogin("trace-1")
    expect(body.error.requestId).toBe("trace-1")
    expect(res.headers.get("x-request-id")).toBe("trace-1")
  })

  test("never repeats an id that was refused", async () => {
    const { res, body } = await refusedLogin("not an id <script>")
    expect(body.error.requestId).not.toContain("<script>")
    // The same id as in the header and the log lines, or nobody can look it up.
    expect(body.error.requestId).toBe(res.headers.get("x-request-id") ?? "missing")
  })
})
