import { describe, expect, test } from "bun:test"
import { createFetchWebhookTransport } from "./transport"

const request = {
  url: "https://hooks.example.com/people",
  method: "POST" as const,
  headers: { "content-type": "application/json" },
  body: "{}",
  timeoutMs: 1_000,
  resolvedAddresses: ["93.184.216.34"],
}

/** An endpoint that gives this answer, and how it was asked. */
function endpoint(response: Response) {
  const calls: RequestInit[] = []
  const send = createFetchWebhookTransport((async (_url: string, init: RequestInit) => {
    calls.push(init)
    return response
  }) as unknown as typeof fetch)
  return { send, calls }
}

describe("webhook transport", () => {
  test("gives the status and the beginning of the answer", async () => {
    const { send } = endpoint(new Response("no such customer", { status: 404 }))
    expect(await send(request)).toEqual({ statusCode: 404, bodySnippet: "no such customer" })
  })

  test("hangs up on an answer that never ends", async () => {
    let chunks = 0
    let cancelled = false
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks += 1
        controller.enqueue(new TextEncoder().encode("x".repeat(500)))
      },
      cancel() {
        cancelled = true
      },
    })
    const { send } = endpoint(new Response(endless))
    expect((await send(request)).bodySnippet).toBe("x".repeat(1_024))
    expect(cancelled).toBe(true)
    expect(chunks).toBeLessThan(10)
  })

  test("an answer that breaks off still counts, because its status has arrived", async () => {
    let sent = false
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return controller.error(new Error("connection reset"))
        sent = true
        controller.enqueue(new TextEncoder().encode("half an ans"))
      },
    })
    const { send } = endpoint(new Response(broken))
    expect(await send(request)).toEqual({ statusCode: 200, bodySnippet: "half an ans" })
  })

  test("does not follow a redirect to an address nobody has checked", async () => {
    const { send, calls } = endpoint(
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
    )
    expect(await send(request)).toEqual({ statusCode: 302, bodySnippet: "" })
    expect(calls).toMatchObject([{ redirect: "manual" }])
  })
})
