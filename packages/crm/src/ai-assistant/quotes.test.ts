import { describe, expect, test } from "bun:test"
import { withoutQuotes } from "./quotes"

const CHAT = "Kündige Maria\nzum 31. März, sie weiß es noch nicht.\nUnd sag es niemandem!"

describe("ai-assistant/quotes", () => {
  test("a quotation is cut however often it was escaped", () => {
    const once = JSON.stringify({ msg: "Input is not valid", input: CHAT })
    const twice = JSON.stringify({ message: `invalid: ${once}` })
    const ascii = once.replace(
      /[^ -~]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    )
    expect(ascii).toContain("K\\u00fcndige")
    for (const said of [once, twice, ascii, `bad input: ${CHAT}`]) {
      const kept = withoutQuotes(said, ["another message", CHAT])
      expect(kept).toContain("[redacted]")
      for (const word of ["ndige", "Maria", "31", "rz", "niemandem"]) {
        expect(kept).not.toContain(word)
      }
    }
  })

  test("the endpoint's own words stay, before and after", () => {
    const said = `{"error":{"message":"Input too long: '${CHAT}' (maximum 4096 tokens)","code":400}}`
    expect(withoutQuotes(said, [CHAT])).toBe(
      `{"error":{"message":"Input too long: '[redacted]!' (maximum 4096 tokens)","code":400}}`,
    )
  })

  test("a part of a long text is cut, and every time it appears", () => {
    const part = "31. März, sie weiß es noch nicht"
    expect(withoutQuotes(`near "${part}", also "${part}"`, [CHAT])).toBe(
      `near "[redacted]", also "[redacted]"`,
    )
  })

  test("a short message is cut as a whole, but not out of other words", () => {
    expect(withoutQuotes(`{"input":"Fire Bob"}`, ["Fire Bob"])).toBe(`{"input":"[redacted]"}`)
    expect(withoutQuotes("the model is invalid", ["valid"])).toBe("the model is invalid")
    expect(withoutQuotes("this is it", ["is"])).toBe("this is it")
  })

  test("a text that quotes nothing comes back unchanged", () => {
    const said = "The reasoning_content in the thinking mode must be passed back to the API 🙂"
    expect(withoutQuotes(said, [CHAT, "", "You are Wax."])).toBe(said)
    expect(withoutQuotes("", [CHAT])).toBe("")
    expect(withoutQuotes(said, [])).toBe(said)
  })
})
