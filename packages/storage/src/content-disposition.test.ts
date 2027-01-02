import { describe, expect, test } from "bun:test"
import { contentDisposition } from "./content-disposition"

/** What RFC 6266 says a browser takes as the file name. */
function nameIn(header: string): string {
  const encoded = /filename\*=UTF-8''([^;]*)$/.exec(header)?.[1]
  return decodeURIComponent(encoded ?? "")
}

describe("contentDisposition", () => {
  test("a plain name", () => {
    expect(contentDisposition("attachment", "offer.pdf")).toBe(
      `attachment; filename="offer.pdf"; filename*=UTF-8''offer.pdf`,
    )
  })

  test.each([
    'a "quoted" name.pdf',
    "back\\slash.pdf",
    "semi;colon.pdf",
    "報告書 2027.pdf",
    "отчёт.pdf",
    "تقرير.pdf",
    "party 🎉.pdf",
    "100%.pdf",
    "it's (1)*.pdf",
  ])("keeps %j readable and stays one header of plain ASCII", (name) => {
    const header = contentDisposition("attachment", name)
    expect(nameIn(header)).toBe(name)
    expect(header).toMatch(
      /^attachment; filename="[^"\\%]*"; filename\*=UTF-8''[A-Za-z0-9%._~!$&+|^`#-]*$/,
    )
  })

  test("a line break cannot start another header", () => {
    const header = contentDisposition("inline", 'a"\r\nSet-Cookie: x=1\u2028b.pdf')
    expect(header).not.toMatch(/[\r\n\u2028]/)
    expect(nameIn(header)).toBe('a" Set-Cookie: x=1 b.pdf')
  })

  test("half a character does not break the link", () => {
    expect(nameIn(contentDisposition("attachment", "broken \ud83c.pdf"))).toBe("broken \ufffd.pdf")
  })

  test("is never without a name", () => {
    expect(nameIn(contentDisposition("attachment", " \n "))).toBe("file")
  })
})
