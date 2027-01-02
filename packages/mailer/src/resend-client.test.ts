import { afterEach, describe, expect, test } from "bun:test"
import { createResendClient, ResendApiError, type ResendClientOptions } from "./resend-client"
import {
  startFakeResendServer,
  type FakeResendOptions,
  type FakeResendServer,
} from "./testing/fake-resend-server"

const email = {
  from: "Ada <ada@example.test>",
  to: ["Grace <grace@example.org>"],
  subject: "Hello",
  text: "Hi Grace",
}

const running: FakeResendServer[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()))
})

async function serve(options: FakeResendOptions = {}, client: Partial<ResendClientOptions> = {}) {
  const server = await startFakeResendServer(options)
  running.push(server)
  return {
    server,
    client: createResendClient({ apiKey: "re_full", baseUrl: server.baseUrl, ...client }),
  }
}

async function failureOf(operation: Promise<unknown>): Promise<ResendApiError> {
  try {
    await operation
  } catch (error) {
    if (error instanceof ResendApiError) return error
    throw error
  }
  throw new Error("expected the request to fail")
}

describe("mailer/resend-client: sending", () => {
  test("sends every field under the name Resend documents", async () => {
    const { server, client } = await serve()
    const result = await client.sendEmail(
      {
        ...email,
        cc: ["c@example.org"],
        bcc: ["b@example.org"],
        replyTo: "team@example.test",
        html: "<p>Hi</p>",
        headers: { "In-Reply-To": "<one@example.org>" },
        tags: { category: "greeting" },
        attachments: [
          {
            fileName: "a.txt",
            contentType: "text/plain",
            content: Buffer.from("file"),
            contentId: "c1",
          },
        ],
      },
      { idempotencyKey: "key-1" },
    )
    expect(server.emails).toEqual([
      {
        id: result.id ?? "",
        idempotencyKey: "key-1",
        body: {
          from: "Ada <ada@example.test>",
          to: ["Grace <grace@example.org>"],
          cc: ["c@example.org"],
          bcc: ["b@example.org"],
          reply_to: "team@example.test",
          subject: "Hello",
          html: "<p>Hi</p>",
          text: "Hi Grace",
          headers: { "In-Reply-To": "<one@example.org>" },
          tags: [{ name: "category", value: "greeting" }],
          attachments: [
            {
              filename: "a.txt",
              content: "ZmlsZQ==",
              content_type: "text/plain",
              content_id: "c1",
            },
          ],
        },
      },
    ])
    expect(server.requests[0]?.headers).toMatchObject({
      authorization: "Bearer re_full",
      "user-agent": "unsealed-crm/1.0",
      "content-type": "application/json",
    })
  })

  test("the same key and body is delivered once", async () => {
    const { server, client } = await serve()
    const first = await client.sendEmail(email, { idempotencyKey: "key-1" })
    expect(await client.sendEmail(email, { idempotencyKey: "key-1" })).toEqual(first)
    expect(server.emails).toHaveLength(1)
    const changed = client.sendEmail({ ...email, text: "Other" }, { idempotencyKey: "key-1" })
    expect(await failureOf(changed)).toMatchObject({ kind: "invalid", retryable: false })
  })

  test("accepted without a readable answer is still accepted", async () => {
    const { server, client } = await serve()
    server.failNext({ status: 200 })
    expect(await client.sendEmail(email)).toEqual({ id: null })
  })
})

describe("mailer/resend-client: what went wrong", () => {
  const cases: Array<{
    name: string
    failure: Parameters<FakeResendServer["failNext"]>[0]
    expected: Partial<ResendApiError>
  }> = [
    {
      name: "a wrong key",
      failure: { status: 401, name: "validation_error", message: "API key is invalid" },
      expected: { kind: "key", retryable: false },
    },
    {
      name: "a wrong key, answered as a bad request",
      failure: { status: 400, name: "validation_error", message: "API key is invalid" },
      expected: { kind: "key", retryable: false },
    },
    {
      name: "an unverified domain",
      failure: {
        status: 403,
        name: "validation_error",
        message: "The x.test domain is not verified",
      },
      expected: { kind: "sender", retryable: false },
    },
    {
      name: "a bad field",
      failure: { status: 422, name: "validation_error", message: "Invalid `to` field" },
      expected: { kind: "invalid", retryable: false, maybeDelivered: false },
    },
    {
      name: "a key that was used for another email",
      failure: { status: 409, name: "invalid_idempotent_request" },
      expected: { kind: "invalid", retryable: false, maybeDelivered: true },
    },
    {
      name: "too many requests",
      failure: { status: 429, name: "rate_limit_exceeded", headers: { "retry-after": "3" } },
      expected: { kind: "rate_limit", retryable: true, retryAfterSeconds: 3 },
    },
    {
      name: "the monthly limit",
      failure: { status: 429, name: "monthly_quota_exceeded" },
      expected: { kind: "quota", retryable: false },
    },
    {
      name: "the same email still on its way",
      failure: { status: 409, name: "concurrent_idempotent_requests" },
      expected: { kind: "unavailable", retryable: true, maybeDelivered: true },
    },
    {
      name: "a failing service that does not answer with JSON",
      failure: { status: 502 },
      expected: {
        kind: "unavailable",
        retryable: true,
        maybeDelivered: true,
        status: 502,
        errorName: null,
      },
    },
    {
      name: "a service that takes nothing at the moment",
      failure: { status: 503, name: "service_unavailable" },
      expected: { kind: "unavailable", retryable: true, maybeDelivered: false },
    },
  ]
  for (const { name, failure, expected } of cases) {
    test(name, async () => {
      const { server, client } = await serve()
      server.failNext(failure)
      expect(await failureOf(client.sendEmail(email))).toMatchObject(expected)
    })
  }

  test("the daily limit says when to try again", async () => {
    const { server, client } = await serve()
    server.failNext({ status: 429, name: "daily_quota_exceeded" })
    const error = await failureOf(client.sendEmail(email))
    expect(error).toMatchObject({ kind: "quota", retryable: true })
    expect(error.retryAfterSeconds).toBeGreaterThan(0)
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(86_400)
  })

  test("no answer and no server are both temporary", async () => {
    // An unknown name as the runtime reports it. Asking a real name server
    // would make this test depend on the network.
    const unknownName = Object.assign(new TypeError("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })
    const { server, client } = await serve({}, { timeoutMs: 60 })
    server.stall = true
    expect(await failureOf(client.sendEmail(email))).toMatchObject({
      kind: "unavailable",
      retryable: true,
      maybeDelivered: true,
    })
    for (const unreachable of [
      createResendClient({ apiKey: "re_full", baseUrl: "http://127.0.0.1:1" }),
      createResendClient({
        apiKey: "re_full",
        fetch: Object.assign(() => Promise.reject(unknownName), { preconnect: () => undefined }),
      }),
    ]) {
      expect(await failureOf(unreachable.sendEmail(email))).toMatchObject({
        kind: "unavailable",
        retryable: true,
        maybeDelivered: false,
      })
    }
  })

  test("the key does not follow a redirect", async () => {
    const other = await serve()
    const { server, client } = await serve()
    server.failNext({
      status: 307,
      name: "redirect",
      headers: { location: `${other.server.baseUrl}/emails` },
    })
    expect(await failureOf(client.sendEmail(email))).toMatchObject({ kind: "unavailable" })
    expect(other.server.requests).toHaveLength(0)
  })

  test("messages carry neither the key nor an address", async () => {
    const { client } = await serve({}, { apiKey: "re_secret\r\nx: 1" })
    const badKey = await failureOf(client.sendEmail(email))
    expect(badKey).toMatchObject({ kind: "key", retryable: false })
    expect(JSON.stringify([badKey.message, String(badKey.cause)])).not.toContain("re_secret")

    const { server, client: other } = await serve()
    server.failNext({ status: 422, name: "validation_error", message: "grace@example.org is bad" })
    const refused = await failureOf(other.sendEmail(email))
    expect(refused.message).toBe("Resend did not accept the email (422 validation_error)")
    expect(refused.detail).toContain("grace@example.org")
  })
})

describe("mailer/resend-client: reading", () => {
  test("domains are read to the last page", async () => {
    const domains = Array.from({ length: 205 }, (_, i) => ({
      name: `D${i}.example.test`,
      status: i === 204 ? "verified" : "pending",
    }))
    const { server, client } = await serve({ domains })
    const found = await client.listDomains()
    expect(found).toHaveLength(205)
    expect(found.at(-1)).toEqual({ name: "d204.example.test", status: "verified", sending: true })
    expect(server.requests).toHaveLength(3)
  })

  test("a sending-only key is told apart from a wrong one", async () => {
    const { client } = await serve({}, { apiKey: "re_sending" })
    expect(await failureOf(client.listDomains())).toMatchObject({ kind: "restricted" })
    expect((await client.sendEmail(email)).id).not.toBeNull()
    const { client: wrong } = await serve({}, { apiKey: "re_wrong" })
    expect(await failureOf(wrong.listDomains())).toMatchObject({ kind: "key" })
  })

  test("a received email: bodies, and header names in lower case", async () => {
    const received = {
      in_1: { html: "<p>Hi</p>", text: "", headers: { "In-Reply-To": "<a@b.test>", n: 4 } },
    }
    const { server, client } = await serve({ received })
    expect(await client.getReceivedEmail("in_1")).toEqual({
      html: "<p>Hi</p>",
      text: null,
      headers: { "in-reply-to": "<a@b.test>" },
    })
    expect(server.requests[0]?.path).toBe("/emails/receiving/in_1?html_format=cid")
  })

  test("an id cannot reach another address of the API", async () => {
    const { server, client } = await serve()
    await failureOf(client.getReceivedEmail("../../domains?x="))
    expect(server.requests[0]?.path).toBe(
      "/emails/receiving/..%2F..%2Fdomains%3Fx%3D?html_format=cid",
    )
  })
})

describe("mailer/resend-client: files of a received email", () => {
  const content = new TextEncoder().encode("%PDF-1.7 hello")
  const files = { "in-1": [{ id: "a1", content }] }

  async function link(options: Parameters<typeof startFakeResendServer>[0]) {
    const { server, client } = await serve(options)
    const [file] = await client.listReceivedAttachments("in-1")
    return { server, client, file }
  }

  test("are listed with a link, and fetched without showing the API key", async () => {
    const { server, client, file } = await link({ receivedFiles: files })
    expect(file).toMatchObject({ id: "a1", sizeBytes: content.byteLength })
    const received = await client.downloadReceivedAttachment(file!.downloadUrl, 100)
    expect(new TextDecoder().decode(received!)).toBe("%PDF-1.7 hello")
    expect(server.requests[0]?.headers.authorization).toStartWith("Bearer ")
    expect(server.requests[1]?.headers.authorization).toBeUndefined()
  })

  test("are not read further than allowed, whatever size was announced", async () => {
    const { client, file } = await link({
      receivedFiles: { "in-1": [{ id: "a1", content: new Uint8Array(200_000), announced: 1 }] },
    })
    expect(await client.downloadReceivedAttachment(file!.downloadUrl, 100_000)).toBeNull()
    expect(await client.downloadReceivedAttachment(file!.downloadUrl, 200_000)).toHaveLength(
      200_000,
    )
  })

  test("a link that no longer works may work again later, with a new list", async () => {
    const { client, file } = await link({ receivedFiles: files })
    const gone = file!.downloadUrl.replace("a1", "a2")
    await expect(client.downloadReceivedAttachment(gone, 100)).rejects.toMatchObject({
      kind: "unavailable",
      status: 404,
      retryable: true,
    })
  })

  test("a link to any other place is not followed", async () => {
    const asked: string[] = []
    const client = createResendClient({
      apiKey: "re_full",
      fetch: (async (url: string) => {
        asked.push(String(url))
        return new Response("ok")
      }) as unknown as typeof fetch,
    })
    for (const url of [
      "http://169.254.169.254/latest/meta-data",
      "http://cdn.resend.app/file",
      "https://resend.app.example.org/file",
      "https://notresend.com/file",
      "file:///etc/passwd",
      "nonsense",
    ]) {
      await expect(client.downloadReceivedAttachment(url, 100)).rejects.toMatchObject({
        retryable: false,
      })
    }
    expect(asked).toEqual([])
    await client.downloadReceivedAttachment("https://cdn.resend.app/a/b?signature=c", 100)
    expect(asked).toEqual(["https://cdn.resend.app/a/b?signature=c"])
  })
})
