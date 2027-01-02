import { describe, expect, test } from "bun:test"
import { createFetchWebhookTransport } from "./transport"

/** What `fetch` was asked to do for this target and these checked addresses. */
async function requestTo(url: string, resolvedAddresses: string[]) {
  let asked: { url: string; init: BunFetchRequestInit } | undefined
  const send = createFetchWebhookTransport((async (to: string, init: BunFetchRequestInit) => {
    asked = { url: to, init }
    return new Response("ok")
  }) as unknown as typeof fetch)
  await send({
    url,
    method: "POST",
    headers: { "content-type": "application/json", "x-signature": "abc" },
    body: "{}",
    timeoutMs: 1_000,
    resolvedAddresses,
  })
  if (!asked) throw new Error("nothing was sent")
  return asked
}

describe("webhook transport: where it connects", () => {
  test("to the checked address, under the name of the target", async () => {
    const { url, init } = await requestTo("https://hooks.example.com:8443/people?a=1", [
      "93.184.216.34",
    ])
    expect(url).toBe("https://93.184.216.34:8443/people?a=1")
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "x-signature": "abc",
      host: "hooks.example.com:8443",
    })
    // The certificate still has to be the one of the target.
    expect(init.tls).toEqual({ serverName: "hooks.example.com" })
  })

  test("IPv4 before IPv6, and over several attempts to every server", async () => {
    const seen = new Set<string>()
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const addresses = ["2606:2800:220:1::1", "93.184.216.34", "93.184.216.35"]
      seen.add((await requestTo("https://hooks.example.com/", addresses)).url)
    }
    expect([...seen].sort()).toEqual(["https://93.184.216.34/", "https://93.184.216.35/"])
    expect((await requestTo("https://hooks.example.com/", ["2606:2800:220:1::1"])).url).toBe(
      "https://[2606:2800:220:1::1]/",
    )
  })

  test("a target that is an address itself is asked as it is, with no name to send", async () => {
    for (const [target, address] of [
      ["https://93.184.216.34/hook", "93.184.216.34"],
      ["https://[2606:2800:220:1::1]/hook", "2606:2800:220:1::1"],
    ] as const) {
      const { url, init } = await requestTo(target, [address])
      expect(url).toBe(target)
      expect(init.tls).toBeUndefined()
    }
  })

  test("nowhere when no address was checked", async () => {
    expect(requestTo("https://hooks.example.com/", [])).rejects.toThrow("no checked address")
  })
})
