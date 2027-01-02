import { expect, test } from "@playwright/test"

import { freePort, startStubApi, startWeb, type Running } from "./own-servers"

/**
 * One build has to work in every environment, and an API that is down must not look like being
 * signed out. Both need a web server with settings of its own; see `own-servers.ts`.
 */

const SESSION = { name: "unsealed_crm_session", value: "any-token" }

test("an unreachable API is an outage with a way back, not a sign-out", async ({ page }) => {
  const apiPort = await freePort()
  const web = await startWeb({ API_URL: `http://127.0.0.1:${apiPort}` })
  let api: Running | undefined
  try {
    await page.context().addCookies([{ ...SESSION, url: web.url }])
    const address = `${web.url}/app/no-such-page?from=outage`
    await page.goto(address)
    await expect(
      page.getByRole("heading", { name: "We can't reach Unsealed CRM right now" }),
    ).toBeVisible()
    await expect(page).toHaveURL(address)

    api = await startStubApi(apiPort, "owner@stub.example")
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(page.getByRole("button", { name: "Account menu for Stub Owner" })).toBeVisible()
    await expect(page).toHaveURL(address)

    // Gone again while someone is working: they keep their page.
    await api.stop()
    const answer = await page.evaluate(async () => {
      const response = await fetch("/api/v1/people")
      return { status: response.status, body: await response.json() }
    })
    expect(answer).toMatchObject({ status: 502, body: { error: { code: "API_UNREACHABLE" } } })
    await expect(page).toHaveURL(address)
  } finally {
    await api?.stop()
    await web.stop()
  }
})

test("addresses are read when the server starts, not when it is built", async ({ request }) => {
  const apiPort = await freePort()
  const api = await startStubApi(apiPort, "owner@stub.example")
  const web = await startWeb({
    API_URL: api.url,
    APP_URL: "https://crm.example.test",
    STORAGE_ENDPOINT: "http://storage.internal:9000",
    STORAGE_PUBLIC_ENDPOINT: "https://files.example.test",
  })
  try {
    const me = await request.get(`${web.url}/api/v1/auth/me`)
    expect((await me.json()).data.user.email).toBe("owner@stub.example")

    const login = await request.get(`${web.url}/login`)
    const policy = login.headers()["content-security-policy"] ?? ""
    expect(policy).toContain(
      "connect-src 'self' wss://crm.example.test https://files.example.test;",
    )
    expect(policy).toContain("upgrade-insecure-requests")
    expect(policy).not.toContain("unsafe-eval")
    expect(login.headers()["strict-transport-security"]).toContain("max-age=")

    // A development address in a script would send customers' browsers to their own machine.
    const html = await login.text()
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]!)
    expect(scripts.length).toBeGreaterThan(0)
    for (const script of scripts) {
      const source = await (await request.get(new URL(script, web.url).href)).text()
      expect(source, script).not.toMatch(/localhost:\d/)
    }
  } finally {
    await web.stop()
    await api.stop()
  }
})

test("a setting that cannot work stops the server and names it", async () => {
  await expect(
    startWeb({ API_URL: "api.example.test", TRUSTED_PROXY_HOPS: "one" }),
  ).rejects.toThrow(
    /stopped with code 1: .*API_URL must be a full http\(s\) address.*TRUSTED_PROXY_HOPS/s,
  )
})
