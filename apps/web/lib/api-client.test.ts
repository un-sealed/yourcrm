import { afterEach, describe, expect, test } from "bun:test"
import { ApiError, apiFetch, apiFetchRaw, problemOf } from "./api-client"

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })
}

/** `navigator.onLine` is a getter in Bun's built-in `navigator`; stub it via defineProperty. */
function setOnline(value: boolean): void {
  Object.defineProperty(navigator, "onLine", { value, configurable: true })
}

describe("web/api-client", () => {
  test("unwraps { data } envelopes", async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () =>
      jsonResponse({ data: { pong: true } })) as unknown as typeof fetch
    try {
      await expect(apiFetch<{ pong: boolean }>("/api/v1/ping")).resolves.toEqual({ pong: true })
    } finally {
      globalThis.fetch = orig
    }
  })

  test("throws ApiError on { error } envelopes with request id", async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () =>
      jsonResponse({ error: { code: "UNAUTHORIZED", message: "nope" } }, 401, {
        "x-request-id": "req-123",
      })) as unknown as typeof fetch
    try {
      const err = await apiFetch("/api/v1/me").catch((e) => e)
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe("UNAUTHORIZED")
      expect((err as ApiError).requestId).toBe("req-123")
    } finally {
      globalThis.fetch = orig
    }
  })

  test("keeps the details of an error, and shows a provider's reason when there is one", async () => {
    const orig = globalThis.fetch
    const message = "Wax is unavailable right now."
    const answerWith = (details?: unknown) => {
      globalThis.fetch = (async () =>
        jsonResponse(
          { error: { code: "AI_PROVIDER_UNAUTHORIZED", message, details } },
          503,
        )) as unknown as typeof fetch
      return apiFetch("/api/v1/ai/chat").catch((error: unknown) => error)
    }
    try {
      const forAdmins = await answerWith({ reason: "The key was refused." })
      expect((forAdmins as ApiError).details).toEqual({ reason: "The key was refused." })
      expect(problemOf(forAdmins, "x")).toEqual({ message, reason: "The key was refused." })
      expect(problemOf(await answerWith(), "x")).toEqual({ message, reason: null })
      // Other errors carry other details, such as the fields of a refused form.
      expect(problemOf(await answerWith({ fields: ["name"] }), "x").reason).toBeNull()
      expect(problemOf(new TypeError("Failed to fetch"), "Could not reach Wax.")).toEqual({
        message: "Could not reach Wax.",
        reason: null,
      })
    } finally {
      globalThis.fetch = orig
    }
  })

  test("apiFetchRaw returns unenveloped JSON (e.g. /health)", async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () =>
      jsonResponse({ status: "ok", version: "0.1.0" })) as unknown as typeof fetch
    try {
      await expect(apiFetchRaw<{ status: string; version: string }>("/health")).resolves.toEqual({
        status: "ok",
        version: "0.1.0",
      })
    } finally {
      globalThis.fetch = orig
    }
  })

  test("apiFetch rejects a missing { data } envelope", async () => {
    const orig = globalThis.fetch
    globalThis.fetch = (async () => jsonResponse({ status: "ok" })) as unknown as typeof fetch
    try {
      const err = await apiFetch("/health").catch((e) => e)
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe("BAD_ENVELOPE")
    } finally {
      globalThis.fetch = orig
    }
  })

  describe("offline writes", () => {
    afterEach(() => setOnline(true))

    test("refuses a mutating call while offline, without touching the network", async () => {
      setOnline(false)
      let called = false
      const orig = globalThis.fetch
      globalThis.fetch = (async () => {
        called = true
        return jsonResponse({ data: {} })
      }) as unknown as typeof fetch
      try {
        const err = await apiFetch("/api/v1/people", { method: "POST", body: {} }).catch((e) => e)
        expect(err).toBeInstanceOf(ApiError)
        expect((err as ApiError).code).toBe("OFFLINE")
        expect(called).toBe(false)
      } finally {
        globalThis.fetch = orig
      }
    })

    test("still lets GET reads reach the network while offline", async () => {
      setOnline(false)
      let called = false
      const orig = globalThis.fetch
      globalThis.fetch = (async () => {
        called = true
        return jsonResponse({ data: [] })
      }) as unknown as typeof fetch
      try {
        await expect(apiFetch("/api/v1/people")).resolves.toEqual([])
        expect(called).toBe(true)
      } finally {
        globalThis.fetch = orig
      }
    })

    test("mutating calls proceed normally once back online", async () => {
      setOnline(true)
      const orig = globalThis.fetch
      globalThis.fetch = (async () =>
        jsonResponse({ data: { id: "p1" } })) as unknown as typeof fetch
      try {
        await expect(apiFetch("/api/v1/people", { method: "POST", body: {} })).resolves.toEqual({
          id: "p1",
        })
      } finally {
        globalThis.fetch = orig
      }
    })
  })
})
