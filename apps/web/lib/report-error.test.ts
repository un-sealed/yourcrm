import { describe, expect, test } from "bun:test"
import { ApiError } from "./api-client"
import { cleanText, createReporter, type ErrorReport } from "./report-error"

function setup({ online = true } = {}) {
  const sent: { report: ErrorReport; reference: string }[] = []
  const report = createReporter({
    send: (body, reference) => void sent.push({ report: body, reference }),
    path: () => "/app/people",
    release: () => "abc123",
    online: () => online,
  })
  return { sent, report }
}

const CHROME_FRAMES = [
  "    at List (https://crm.example/_next/static/chunks/a1.js?dpl=x:1:234)",
  "    at div (<anonymous>)",
].join("\n")

function failure(message: string, name = "TypeError"): Error {
  const error = new Error(message)
  error.name = name
  error.stack = `${name}: ${message}\n${CHROME_FRAMES}`
  return error
}

describe("cleanText", () => {
  test("drops what came from a record or a form", () => {
    expect(cleanText(`Unexpected token 'A', "Ada Lovela"... is not valid JSON`)).toBe(
      `Unexpected token 'A', "…"... is not valid JSON`,
    )
    expect(cleanText("bad value ada@example.com")).toBe("bad value [email]")
    expect(cleanText("cannot call +49 170 1234567 now")).toBe("cannot call [number] now")
    expect(cleanText('cut off in the middle "Ada Love')).toBe('cut off in the middle "…"')
  })

  test("keeps the names of our own code", () => {
    const message = "Cannot read properties of undefined (reading 'name')"
    expect(cleanText(message)).toBe(message)
  })

  test("addresses lose what follows the path", () => {
    expect(cleanText("loading https://crm.example/app/people?q=Ada#x failed")).toBe(
      "loading https://crm.example/app/people failed",
    )
  })
})

describe("createReporter", () => {
  test("sends what broke and where, under the reference people are shown", () => {
    const { sent, report } = setup()
    const reference = report(failure("rows is null"))
    expect(sent).toEqual([
      {
        reference: reference!,
        report: {
          name: "TypeError",
          message: "rows is null",
          stack: CHROME_FRAMES.replace("?dpl=x", ""),
          path: "/app/people",
          release: "abc123",
        },
      },
    ])
  })

  test("the stack does not bring back the text that was cleaned from the message", () => {
    const { sent, report } = setup()
    report(failure(`Unexpected token, "Ada Lovelace\nSecret Street 1" is not valid JSON`))
    expect(JSON.stringify(sent)).not.toContain("Ada")
    expect(JSON.stringify(sent)).not.toContain("Secret Street")
  })

  test("one error seen twice is one report with one reference", () => {
    const { sent, report } = setup()
    const first = report(failure("same"))
    expect(report(failure("same"))).toBe(first)
    expect(sent).toHaveLength(1)
  })

  test("a page that breaks over and over stops reporting, and shows no code it did not send", () => {
    const { sent, report } = setup()
    const references = Array.from({ length: 30 }, (_, i) => report(failure(`broken ${i}`)))
    expect(sent).toHaveLength(10)
    expect(references.slice(10).every((reference) => reference === null)).toBe(true)
  })

  test("offline nothing can be sent, so there is no code that would lead nowhere", () => {
    const { sent, report } = setup({ online: false })
    expect(report(failure("Failed to load chunk 12"))).toBeNull()
    expect(sent).toHaveLength(0)
  })

  test("a failed API call is in the log already: its own id is the reference", () => {
    const { sent, report } = setup()
    expect(report(new ApiError("INTERNAL", "Ada exists", 500, "req-1"))).toBe("req-1")
    expect(report(new ApiError("OFFLINE", "You're offline", 0))).toBeNull()
    expect(sent).toHaveLength(0)
  })

  test("an error of the web server is in its log under the digest", () => {
    const { sent, report } = setup()
    expect(report(Object.assign(new Error("hidden"), { digest: "4242" }))).toBe("4242")
    expect(sent).toHaveLength(0)
  })

  test("noise and other people's code are not reported", () => {
    const { sent, report } = setup()
    expect(report(failure("The user aborted a request.", "AbortError"))).toBeNull()
    expect(report(failure("Failed to fetch"))).toBeNull()
    expect(report(new Error("ResizeObserver loop completed with undelivered notifications."))).toBe(
      null,
    )
    const extension = failure("x is undefined")
    extension.stack = "TypeError: x\n    at f (chrome-extension://abc/content.js:1:1)"
    expect(report(extension)).toBeNull()
    expect(sent).toHaveLength(0)
  })

  test("a thrown value that is no error gives only its kind away", () => {
    const { sent, report } = setup()
    report({ name: "Ada", phone: "+49 170 1234567" })
    expect(sent[0]?.report.message).toBe("Thrown value of type object")
  })
})
