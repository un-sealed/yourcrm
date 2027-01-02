import { describe, expect, test } from "bun:test"
import { attachmentProblem } from "./composer"

const MB = 1024 * 1024

describe("web/email attachments", () => {
  test("counts what is already attached together with the new files", () => {
    expect(attachmentProblem([{ size: 10 * MB }, { size: 8 * MB }])).toBeNull()
    expect(attachmentProblem([{ size: 10 * MB }, { size: 8 * MB + 1 }])).toBe(
      "The files of one email can have up to 18 MB together.",
    )
  })

  test("no more files than the server takes", () => {
    const files = (count: number) => Array.from({ length: count }, () => ({ size: 1 }))
    expect(attachmentProblem(files(25))).toBeNull()
    expect(attachmentProblem(files(26))).toBe("One email can carry up to 25 files.")
  })
})
