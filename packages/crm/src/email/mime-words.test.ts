import { describe, expect, test } from "bun:test"
import { decodeEmailHeaderText } from "./mime-words"

describe("email/mime-words", () => {
  test("names in the two encodings and other character sets", () => {
    expect(decodeEmailHeaderText("=?UTF-8?Q?J=C3=B6rg_M=C3=BCller?=")).toBe("Jörg Müller")
    expect(decodeEmailHeaderText("=?utf-8?B?5bGx55Sw5aSq6YOO?=")).toBe("山田太郎")
    expect(decodeEmailHeaderText("=?iso-8859-1?q?Andr=E9?= Dupont")).toBe("André Dupont")
  })

  test("a character split over two words, and the fold between them", () => {
    expect(decodeEmailHeaderText("=?UTF-8?Q?Caf=C3?=\r\n =?UTF-8?Q?=A9_au_lait?=")).toBe(
      "Café au lait",
    )
    expect(decodeEmailHeaderText("=?UTF-8?Q?a?= =?iso-8859-1?Q?=E9?=")).toBe("aé")
  })

  test("everything else stays as it was", () => {
    for (const text of ["", "Ada Lovelace", "2 + 2 =? 4", "=?unknown-charset?Q?x?="]) {
      expect(decodeEmailHeaderText(text)).toBe(text)
    }
  })
})
