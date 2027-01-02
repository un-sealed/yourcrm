import { describe, expect, test } from "bun:test"
import { describeError, REDACTED, scrub, scrubText } from "./scrub"

const SESSION_TOKEN = "q3VfR8sT1uWxYz0AbCdEfGhIjKlMnOpQrStUvWxYz12"
const UUID = "54fb4625-c8b5-4daf-87e4-85b241f68ad0"

describe("observability/scrub: text", () => {
  test.each([
    ["a bearer header", "Authorization: Bearer abc.def", "Authorization: Bearer [redacted]"],
    ["an API key", "key ucrm_sk_0123456789abcdef used", "key ucrm_sk_[redacted] used"],
    ["an old API key", "key ycrm_sk_0123456789abcdef used", "key ycrm_sk_[redacted] used"],
    ["a provider key", "401 for sk-proj-abcdefgh12345678", "401 for sk_[redacted]"],
    ["a JWT", "got eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0", "got [redacted]"],
    ["a session token", `token ${SESSION_TOKEN} unknown`, "token [redacted] unknown"],
    [
      "a database password",
      "postgres://crm:hunter2@db:5432/crm refused",
      "postgres://[redacted]@db:5432/crm refused",
    ],
    ["a Redis password", "redis://:hunter2@cache:6379 down", "redis://[redacted]@cache:6379 down"],
    ["a query string", "GET /verify?token=abc&x=1 failed", "GET /verify?[redacted] failed"],
    ["a named secret", "login failed, token=abc123secret", "login failed, token=[redacted]"],
    [
      "secrets in JSON",
      '{"password":"Hunter-2-go","clientSecret": "s3cr","id":7}',
      '{"password":"[redacted]","clientSecret": "[redacted]","id":7}',
    ],
    ["a mail password", "bad SMTP_PASS=hunter2 in .env", "bad SMTP_PASS=[redacted] in .env"],
    ["a login link", "open /app#access_token=abcd&x=1", "open /app#access_token=[redacted]&x=1"],
    ["an email address", "mail to ada@example.com bounced", "mail to [email] bounced"],
    ["a foreign phone number", "call +44 20 7946 0958 failed", "call [phone] failed"],
    ["a US phone number", "call (415) 555-0134 failed", "call [phone] failed"],
  ])("removes %s and keeps the rest", (_name, text, expected) => {
    expect(scrubText(text)).toBe(expected)
    // Texts often pass through twice, once as an error and once as a log line.
    expect(scrubText(expected)).toBe(expected)
  })

  test("keeps what is needed to find the problem", () => {
    for (const text of [
      `person ${UUID} not found`,
      `/api/v1/people/${UUID}`,
      "connect ECONNREFUSED 127.0.0.1:5432",
      "at run (/app/node_modules/.bun/postgres@3.4.9/node_modules/postgres/src/index.js:12:3)",
      "took 1250 ms, 42 rows, 2027-01-02T04:58:49.000Z",
      "Is this right? yes",
      "Unexpected token: }",
      "maxTokens: 800 is too low",
      'password authentication failed for user "crm"',
    ]) {
      expect(scrubText(text)).toBe(text)
    }
  })

  test("drops the values Drizzle adds to a failed query", () => {
    const text = 'Failed query: insert into "people" ("name") values ($1)\nparams: Ada Lovelace,x'
    expect(scrubText(text)).toBe(
      `Failed query: insert into "people" ("name") values ($1)\nparams: ${REDACTED}`,
    )
  })

  test("drops the value Postgres quotes back", () => {
    expect(scrubText('invalid input syntax for type uuid: "Ada Lovelace"')).toBe(
      `invalid input syntax for type uuid: "${REDACTED}"`,
    )
  })

  test("hostile text stays fast and short", () => {
    // Anyone may post a browser error report, so these must not be slow.
    const started = performance.now()
    for (const unit of ["?", "a", "a@", "+1", "://a", "Bearer ", "eyJa.", "sk-", '"', "token "]) {
      expect(scrubText(unit.repeat(200_000)).length).toBeLessThanOrEqual(40_000)
    }
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe("observability/scrub: fields", () => {
  test("redacts by name, whatever the spelling", () => {
    const fields = {
      password: "a",
      "X-Api-Key": "b",
      client_secret: "c",
      setCookie: "d",
      sessionToken: "e",
      SENTRY_DSN: "f",
      // How mail libraries and our own SMTP_PASS spell it.
      pass: "h",
      SMTP_PASS: "i",
      firstName: "Ada",
      emailAddress: "g",
      clientIp: "203.0.113.5",
    }
    for (const value of Object.values(scrub(fields) as object)) expect(value).toBe(REDACTED)
  })

  test("keeps ordinary fields, numbers and switches", () => {
    const fields = { requestId: UUID, route: "/people/:id", maxTokens: 800, hasPassword: true }
    expect(scrub(fields)).toEqual(fields)
  })

  test("looks inside nested objects and lists", () => {
    expect(scrub({ body: { items: [{ token: "x", id: 1 }] } })).toEqual({
      body: { items: [{ token: REDACTED, id: 1 }] },
    })
  })

  test("always returns something JSON can hold", () => {
    const circular: Record<string, unknown> = { id: 1 }
    circular.self = circular
    expect(scrub(circular)).toEqual({ id: 1, self: "[circular]" })
    expect(scrub({ big: 10n, fn: () => 1, when: new Date(0), bad: new Date(NaN) })).toEqual({
      big: "10",
      fn: "[function]",
      when: "1970-01-01T00:00:00.000Z",
      bad: null,
    })
    const deep = { a: { a: { a: { a: { a: { a: 1 } } } } } }
    expect(JSON.stringify(scrub(deep))).toContain("[too deep]")
  })

  test("never throws, even for an object that does", () => {
    const hostile = {
      get boom(): string {
        throw new Error("no")
      },
    }
    expect(scrub(hostile)).toBe("[unreadable]")
  })
})

describe("observability/scrub: errors", () => {
  test("follows the causes, outermost first", () => {
    const reason = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })
    const [outer, cause] = describeError(new Error("Failed query", { cause: reason }))
    expect(outer?.message).toBe("Failed query")
    expect(cause).toMatchObject({ message: "connect ECONNREFUSED", code: "ECONNREFUSED" })
  })

  test("names the class when the error itself is only called Error", () => {
    class QueryError extends Error {}
    const [details] = describeError(new QueryError("x"))
    expect(details?.type).toBe("QueryError")
    expect(details?.frames).toStartWith("at ")
  })

  test("takes the first error of an aggregate that has no cause", () => {
    const chain = describeError(new AggregateError([new Error("over IPv6")], "all failed"))
    expect(chain.map((error) => error.message)).toEqual(["all failed", "over IPv6"])
  })

  test("the stack does not bring the message back in", () => {
    // The message contains a line that looks like a stack frame.
    const error = new Error("no Ada\nparams: x\n    at ada (ada@example.com:1:1)")
    const [details] = describeError(error)
    expect(JSON.stringify(details)).not.toMatch(/example\.com|at ada/)
    expect(details?.frames).toContain("scrub.test.ts")
  })

  test("a loop of causes ends", () => {
    const first = new Error("first")
    first.cause = new Error("second", { cause: first })
    expect(describeError(first).length).toBeLessThanOrEqual(4)
  })

  test("describes things that are not errors", () => {
    expect(describeError("plain text")[0]?.message).toBe("plain text")
    expect(describeError({ password: "x", id: 1 })[0]?.message).toBe(
      `{"password":"${REDACTED}","id":1}`,
    )
    expect(describeError(undefined)[0]?.message).toBe("undefined")
  })
})
