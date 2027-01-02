import type { Page } from "@playwright/test"

/**
 * Stands in for `GET /api/v1/integrations/channels`. The real answer depends
 * on the server and on what the workspace connected, so specs that need a
 * channel in a certain state say so here.
 */

export type ChannelStub = {
  available: boolean
  status: string
  reason: string | null
  simulated: boolean
  connectable: boolean
}

export const READY: ChannelStub = {
  available: true,
  status: "ready",
  reason: null,
  simulated: false,
  connectable: true,
}

export const NOT_OFFERED: ChannelStub = {
  available: false,
  status: "not_offered",
  reason: "It is not available yet.",
  simulated: false,
  connectable: false,
}

export const NOT_CONNECTED: ChannelStub = {
  ...NOT_OFFERED,
  status: "not_connected",
  connectable: true,
}

/** Every channel works, except for what `states` says. */
export async function stubChannels(
  page: Page,
  states: Partial<Record<"email" | "calling" | "whatsapp", ChannelStub>> = {},
): Promise<void> {
  await page.route("**/api/v1/integrations/channels", (route) =>
    route.fulfill({
      json: { data: { email: READY, calling: READY, whatsapp: READY, ...states } },
    }),
  )
}
