import { describe, expect, test } from "bun:test"
import { ApiError } from "./api-client"
import { problemText, whatToDo } from "./problem-text"

describe("problemText", () => {
  test("repeats how long the API says to wait, and only guesses for a proxy", () => {
    const tomorrow = "Too many codes today. Try again tomorrow."
    expect(problemText(new ApiError("RATE_LIMITED", tomorrow, 429))).toBe(tomorrow)
    expect(problemText(new ApiError("REQUEST_FAILED", "Too Many Requests", 429))).toContain(
      "Wait a few minutes",
    )
  })

  test("trouble on our side is explained only when the person can do something about it", () => {
    const useRecoveryCode = "To log in, use a recovery code."
    expect(problemText(new ApiError("TWO_STEP_UNAVAILABLE", useRecoveryCode, 503))).toBe(
      useRecoveryCode,
    )
    expect(problemText(new ApiError("INTERNAL", "relation does not exist", 500))).toBe(
      "Something went wrong on our side. Try again in a moment.",
    )
  })
})

describe("whatToDo", () => {
  test("leaves out what the heading says already", () => {
    expect(whatToDo("This link has expired. Ask for a new one.")).toBe("Ask for a new one.")
    expect(whatToDo("This link was already used.")).toBe("")
  })
})
