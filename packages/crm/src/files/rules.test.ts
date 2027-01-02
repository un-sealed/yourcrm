import { describe, expect, test } from "bun:test"
import { StorageFullError, FileTooLargeError } from "./errors"
import {
  cleanFileName,
  downloadTypeOf,
  formatBytes,
  isProgram,
  mimeTypeOf,
  previewOf,
} from "./rules"

describe("files/rules", () => {
  test.each([
    ["offer.pdf", "offer.pdf"],
    ['Angebot "Müller & Söhne" (1).pdf', 'Angebot "Müller & Söhne" (1).pdf'],
    ["報告書 2027.pdf", "報告書 2027.pdf"],
    ["two\r\nlines\u2028and\ttabs.pdf", "two lines and tabs.pdf"],
    ["../../etc/passwd", ".._.._etc_passwd"],
    ["C:\\fakepath\\offer.pdf", "C:_fakepath_offer.pdf"],
    ["setup.exe. . ", "setup.exe"],
    ["annual-\u202efdp.exe", "annual-fdp.exe"],
    ["half \ud83c.txt", "half \ufffd.txt"],
    ["\u0000\n ", "file"],
    ["..", "file"],
  ])("the name %j is shown as %j", (typed, shown) => {
    expect(cleanFileName(typed)).toBe(shown)
  })

  test("a long name is cut, but keeps its extension and whole letters", () => {
    const name = cleanFileName(`${"🎉".repeat(300)}.pdf`)
    expect([...name]).toHaveLength(200)
    expect(name).toEndWith("🎉.pdf")
  })

  test.each([
    ["setup.exe", "application/pdf"],
    ["SETUP.EXE", ""],
    ["invoice.pdf.js", "text/plain"],
    ["run.ps1", ""],
    ["app.apk", ""],
    ["no-extension", "application/x-msdownload"],
    [cleanFileName("setup.exe."), ""],
    [cleanFileName("invoice.pdf\u202e.exe"), ""],
  ])("%j (%s) is a program", (name, type) => {
    expect(isProgram(name, type)).toBe(true)
  })

  test.each(["offer.pdf", "page.html", "logo.svg", "archive.zip", "macro.xlsm", "exe", "notes"])(
    "%j is not",
    (name) => {
      expect(isProgram(name, "application/octet-stream")).toBe(false)
    },
  )

  test("the type comes from the browser, or from the name when it says nothing useful", () => {
    expect(mimeTypeOf("a.pdf", "Application/PDF; charset=binary")).toBe("application/pdf")
    expect(mimeTypeOf("a.pdf", "")).toBe("application/pdf")
    expect(mimeTypeOf("a.pdf", "nonsense\r\nx: y")).toBe("application/pdf")
    expect(mimeTypeOf("a.pdf", "text/html")).toBe("text/html")
    expect(mimeTypeOf("a.unknown", null)).toBe("application/octet-stream")
  })

  test("only images and PDF are shown, and nothing that can run is saved as what it is", () => {
    expect(previewOf("image/png")).toBe("image")
    expect(previewOf("application/pdf")).toBe("pdf")
    for (const type of [
      "image/svg+xml",
      "text/html",
      "application/xhtml+xml",
      "text/plain",
      null,
    ]) {
      expect(previewOf(type)).toBeNull()
    }
    for (const type of ["image/svg+xml", "text/html", "application/xhtml+xml", "text/xml"]) {
      expect(downloadTypeOf(type)).toBe("application/octet-stream")
    }
    const word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    expect(downloadTypeOf(word)).toBe(word)
    expect(downloadTypeOf("image/png")).toBe("image/png")
  })

  test("sizes are rounded so that a message never contradicts itself", () => {
    expect([1, 1_024, 1_536, 26_214_400, 26_214_401, 10_737_418_240].map(formatBytes)).toEqual([
      "1 byte",
      "1 KB",
      "1.5 KB",
      "25 MB",
      "25.1 MB",
      "10 GB",
    ])
    expect(new FileTooLargeError(26_214_401, 26_214_400).message).toBe(
      "This file is too large (25.1 MB). A file can have up to 25 MB.",
    )
    expect(new StorageFullError(10_737_418_240).message).toContain("can store 10 GB")
  })
})
