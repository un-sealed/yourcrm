import { describe, expect, test } from "bun:test"
import { fileKind } from "./file-kind"

describe("fileKind", () => {
  test("classifies by MIME type", () => {
    expect(fileKind("application/pdf", "x")).toBe("pdf")
    expect(fileKind("image/png", "x")).toBe("image")
    expect(fileKind("video/mp4", "x")).toBe("media")
    expect(fileKind("text/csv", "x")).toBe("sheet")
    expect(
      fileKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x"),
    ).toBe("doc")
    expect(fileKind("application/zip", "x")).toBe("archive")
  })

  test("falls back to the extension when MIME is missing or generic", () => {
    expect(fileKind(null, "Q3 forecast.XLSX")).toBe("sheet")
    expect(fileKind("application/octet-stream", "contract.pdf")).toBe("pdf")
    expect(fileKind(null, "README")).toBe("other")
    expect(fileKind(null, ".env")).toBe("other")
  })
})
