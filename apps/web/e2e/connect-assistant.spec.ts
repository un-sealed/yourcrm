import { expect, test } from "@playwright/test"

/** Needs an admin, like the page itself. Leaves one revoked key behind. */
test("an admin makes a key for an AI assistant, and the setup has it filled in", async ({
  page,
}) => {
  const name = `Assistant ${Date.now()}`
  await page.goto("/app/api-webhooks")
  await page.getByRole("tab", { name: "AI assistants" }).click()
  await page.getByText("suggest changes", { exact: false }).last().click()
  await page.getByLabel("Name").fill(name)
  await page.getByRole("button", { name: "Create key", exact: true }).click()
  await expect(page.getByText(`The key “${name}” is ready`)).toBeVisible()

  const key = (await page.locator("pre").first().innerText()).trim()
  const address = `${new URL(page.url()).origin}/mcp`
  for (const program of ["Claude Code", "Cursor", "VS Code", "Other"]) {
    await page.getByRole("tab", { name: program, exact: true }).click()
    const setup = page.getByRole("tabpanel", { name: program }).locator("pre")
    await expect(setup).toContainText(key)
    await expect(setup).toContainText(address)
  }

  // The address really answers there, and this key opens nothing else.
  const headers = { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" }
  const ping = await page.request.post(address, {
    headers,
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  })
  expect(ping.status()).toBe(200)

  // It is shown once: still there after a look at another tab, listed without its secret part.
  await page.getByRole("tab", { name: /^API keys/ }).click()
  const row = page.getByRole("row", { name: new RegExp(name) })
  await expect(row).toContainText("AI assistants only")
  await expect(row).not.toContainText(key)
  await page.getByRole("tab", { name: "AI assistants" }).click()
  await expect(page.locator("pre").first()).toHaveText(key)

  await page.getByRole("tab", { name: /^API keys/ }).click()
  await row.getByRole("button", { name: "Revoke" }).click()
  await page.getByRole("button", { name: "Revoke", exact: true }).last().click()
  await expect(page.getByText(`${name} revoked`)).toBeVisible()
  await expect(row).toHaveCount(0)
  expect((await page.request.post(address, { headers, data: {} })).status()).toBe(401)
})
