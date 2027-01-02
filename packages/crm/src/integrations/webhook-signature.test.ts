import { describe, expect, test } from "bun:test"
import {
  IntegrationSignatureError,
  requireIntegrationWebhookAuthentic,
  requireIntegrationWebhookSignature,
  signIntegrationSvixWebhook,
  signIntegrationWebhookBody,
  verifyIntegrationSvixSignature,
  verifyIntegrationWebhookSignature,
} from "./webhook-signature"

const SECRET = "whsec_0123456789abcdef0123456789abcdef"
const BODY = JSON.stringify({ id: "evt_1", type: "message.received" })

describe("integrations/webhook signature", () => {
  test("a signature produced by the shared helper verifies", () => {
    const signature = signIntegrationWebhookBody({
      secret: SECRET,
      rawBody: BODY,
      algorithm: "sha256",
      prefix: "sha256=",
    })
    expect(signature.startsWith("sha256=")).toBe(true)
    expect(
      verifyIntegrationWebhookSignature({
        secret: SECRET,
        rawBody: BODY,
        algorithm: "sha256",
        prefix: "sha256=",
        signature,
      }),
    ).toBe(true)
  })

  test("a bad signature is rejected", () => {
    const tampered = signIntegrationWebhookBody({
      secret: "whsec_the-attackers-own-guessed-secret",
      rawBody: BODY,
      algorithm: "sha256",
      prefix: "sha256=",
    })
    expect(
      verifyIntegrationWebhookSignature({
        secret: SECRET,
        rawBody: BODY,
        algorithm: "sha256",
        prefix: "sha256=",
        signature: tampered,
      }),
    ).toBe(false)
  })

  test("a modified body invalidates a previously valid signature", () => {
    const signature = signIntegrationWebhookBody({
      secret: SECRET,
      rawBody: BODY,
      algorithm: "sha256",
    })
    expect(
      verifyIntegrationWebhookSignature({
        secret: SECRET,
        rawBody: `${BODY} `,
        algorithm: "sha256",
        signature,
      }),
    ).toBe(false)
  })

  test("missing, empty and truncated signatures are rejected, never thrown on", () => {
    const base = { secret: SECRET, rawBody: BODY, algorithm: "sha256" } as const
    const valid = signIntegrationWebhookBody(base)
    expect(verifyIntegrationWebhookSignature({ ...base, signature: null })).toBe(false)
    expect(verifyIntegrationWebhookSignature({ ...base, signature: undefined })).toBe(false)
    expect(verifyIntegrationWebhookSignature({ ...base, signature: "   " })).toBe(false)
    expect(verifyIntegrationWebhookSignature({ ...base, signature: valid.slice(0, 20) })).toBe(
      false,
    )
    expect(verifyIntegrationWebhookSignature({ ...base, signature: `${valid}00` })).toBe(false)
  })

  test("an empty stored secret can never verify", () => {
    expect(
      verifyIntegrationWebhookSignature({
        secret: "",
        rawBody: BODY,
        algorithm: "sha256",
        signature: signIntegrationWebhookBody({ secret: "", rawBody: BODY, algorithm: "sha256" }),
      }),
    ).toBe(false)
  })

  test("the declared prefix must be present", () => {
    const unprefixed = signIntegrationWebhookBody({
      secret: SECRET,
      rawBody: BODY,
      algorithm: "sha256",
    })
    expect(
      verifyIntegrationWebhookSignature({
        secret: SECRET,
        rawBody: BODY,
        algorithm: "sha256",
        prefix: "sha256=",
        signature: unprefixed,
      }),
    ).toBe(false)
  })

  test("base64 and sha512 variants round-trip", () => {
    for (const [algorithm, encoding] of [
      ["sha512", "base64"],
      ["sha1", "hex"],
    ] as const) {
      const signature = signIntegrationWebhookBody({
        secret: SECRET,
        rawBody: BODY,
        algorithm,
        encoding,
      })
      expect(
        verifyIntegrationWebhookSignature({
          secret: SECRET,
          rawBody: BODY,
          algorithm,
          encoding,
          signature,
        }),
      ).toBe(true)
    }
  })

  test("requireIntegrationWebhookSignature throws UNAUTHORIZED on a bad signature", () => {
    expect(() =>
      requireIntegrationWebhookSignature({
        secret: SECRET,
        rawBody: BODY,
        algorithm: "sha256",
        signature: "sha256=deadbeef",
      }),
    ).toThrow(IntegrationSignatureError)
    const err = new IntegrationSignatureError()
    expect(err.code).toBe("UNAUTHORIZED")
  })
})

describe("integrations/svix signature", () => {
  // The example Svix publishes for people who verify by hand.
  const secret = "whsec_plJ3nmyCDGBKInavdOK15jsl"
  const rawBody = '{"event_type":"ping","data":{"success":true}}'
  const now = new Date(1_731_705_121_000)
  const headers = {
    "svix-id": "msg_loFOjxBNrRLzqYUf",
    "svix-timestamp": "1731705121",
    "svix-signature": "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
  }
  const verify = (change: Partial<Parameters<typeof verifyIntegrationSvixSignature>[0]> = {}) =>
    verifyIntegrationSvixSignature({ secret, headers, rawBody, now, ...change })

  test("the published example verifies, and our own signer agrees with it", () => {
    expect(verify()).toBe(true)
    expect(
      signIntegrationSvixWebhook({ secret, id: headers["svix-id"], sentAt: now, rawBody }),
    ).toEqual(headers)
  })

  test("body, id, time and secret are all covered", () => {
    expect(verify({ rawBody: rawBody.replace("true", "false") })).toBe(false)
    expect(verify({ headers: { ...headers, "svix-id": "msg_other" } })).toBe(false)
    expect(verify({ headers: { ...headers, "svix-timestamp": "1731705122" } })).toBe(false)
    expect(verify({ secret: "whsec_AAAAAAAAAAAAAAAAAAAAAAAA" })).toBe(false)
  })

  test("a captured delivery stops working after five minutes, in both directions", () => {
    const after = (seconds: number) => new Date(now.getTime() + seconds * 1000)
    expect(verify({ now: after(299) })).toBe(true)
    expect(verify({ now: after(301) })).toBe(false)
    expect(verify({ now: after(-301) })).toBe(false)
  })

  test("any signature in the list will do, which is how a secret is replaced", () => {
    const signature = headers["svix-signature"]
    const list = (value: string) => ({ headers: { ...headers, "svix-signature": value } })
    expect(verify(list(`v1,b2xk ${signature}`))).toBe(true)
    expect(verify(list("v1,b2xk v1,bmV3"))).toBe(false)
    expect(verify(list(signature.replace("v1,", "v2,")))).toBe(false)
  })

  test("missing or broken parts are refused, never thrown", () => {
    for (const name of Object.keys(headers)) {
      expect(verify({ headers: { ...headers, [name]: "" } })).toBe(false)
    }
    expect(verify({ headers: { ...headers, "svix-timestamp": "1731705121.5" } })).toBe(false)
    expect(verify({ secret: "whsec_" })).toBe(false)
    expect(verify({ secret: "not a secret" })).toBe(false)
  })

  test("the provider's scheme decides which check runs", () => {
    const handle = async () => ({ status: "processed" as const })
    const spec = { scheme: "svix", handle } as const
    const delivery = { secret, headers, rawBody, now }
    expect(() => requireIntegrationWebhookAuthentic(spec, delivery)).not.toThrow()
    expect(() => requireIntegrationWebhookAuthentic(spec, { ...delivery, rawBody: "{}" })).toThrow(
      IntegrationSignatureError,
    )
    const hmac = { ...spec, scheme: "hmac", signatureHeader: "X-Sig", algorithm: "sha256" } as const
    const signature = signIntegrationWebhookBody({ secret, rawBody, algorithm: "sha256" })
    expect(() =>
      requireIntegrationWebhookAuthentic(hmac, { ...delivery, headers: { "x-sig": signature } }),
    ).not.toThrow()
    // A valid Svix delivery proves nothing to a provider that signs differently.
    expect(() => requireIntegrationWebhookAuthentic(hmac, delivery)).toThrow()
  })
})
