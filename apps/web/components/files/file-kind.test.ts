import { describe, expect, test } from "bun:test"
import { fileKind, fileTypeName } from "./file-kind"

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

describe("fileTypeName", () => {
  const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

  test("says what people call it", () => {
    expect(fileTypeName("application/pdf", "offer.pdf")).toBe("PDF document")
    expect(fileTypeName(WORD, "Offer.DOCX")).toBe("Word document")
    expect(fileTypeName("image/png", "logo.png")).toBe("PNG image")
  })

  test("goes by the type when the name says something else or nothing", () => {
    expect(fileTypeName("image/png", "notes.txt")).toBe("Image")
    expect(fileTypeName(WORD, "offer")).toBe("Document")
    expect(fileTypeName("application/octet-stream", "drawing.dwg")).toBe("DWG file")
    expect(fileTypeName("application/octet-stream", "報告")).toBe("File")
  })
})
