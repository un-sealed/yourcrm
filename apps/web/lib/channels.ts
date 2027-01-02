/**
 * What the API says about email, calling and WhatsApp
 * (`GET /api/v1/integrations/channels`).
 *
 * The rule behind this file: a call or a message that nobody can deliver is
 * explained or left out. It is never offered and then fails after the click.
 */

export type ChannelId = "email" | "calling" | "whatsapp"

export type ChannelState = {
  available: boolean
  status: "ready" | "not_connected" | "connection_error" | "not_offered"
  /** One sentence for everybody in the workspace. Null while the channel works. */
  reason: string | null
  /** Development servers only: what is sent is written down and reaches nobody. */
  simulated: boolean
  /** An admin can connect a provider for it under Integrations. */
  connectable: boolean
}

export type Channels = Record<ChannelId, ChannelState>

/**
 * Does the channel belong in the navigation and the command palette?
 *
 * A connection that broke keeps its entry, because its conversations are
 * still there to read. `undefined` (not answered yet) has none: an entry may
 * appear, but it must not appear and then vanish.
 */
export function channelInNav(state: ChannelState | undefined): boolean {
  if (state === undefined) return false
  return state.available || state.simulated || state.status === "connection_error"
}

/** "Calling", or "Calling (simulated)" on a server where nobody is really called. */
export function channelLabel(label: string, state: ChannelState | undefined): string {
  return state?.simulated ? `${label} (simulated)` : label
}

const SIMULATED_TEXT: Record<ChannelId, string> = {
  email: "Email is simulated on this server. Messages are written down and never delivered.",
  calling: "Calls are simulated on this server. They are written down and nobody is called.",
  whatsapp: "WhatsApp is simulated on this server. Messages are written down and never delivered.",
}

/** What to say when the API could not tell whether the channel works. It claims nothing about it. */
export const CHANNEL_UNKNOWN: Record<ChannelId, { title: string; text: string }> = {
  email: {
    title: "Could not check your mailbox",
    text: "You can read everything. Writing has to wait until the check works.",
  },
  calling: {
    title: "Could not check your phone service",
    text: "You can log calls. Calling from here has to wait until the check works.",
  },
  whatsapp: {
    title: "Could not check WhatsApp",
    text: "You can read everything. Writing has to wait until the check works.",
  },
}

const NAMES: Record<ChannelId, string> = {
  email: "Email",
  calling: "Calling",
  whatsapp: "WhatsApp",
}

const CONNECT_LABELS: Record<ChannelId, string> = {
  email: "Connect a mailbox",
  calling: "Connect a phone service",
  whatsapp: "Connect WhatsApp",
}

export type ChannelNoticeText = {
  title: string
  text: string
  /** Label of the link to Integrations, or null when this person has nothing to do there. */
  action: string | null
}

/**
 * What to tell people about a channel, or null when it simply works.
 * `canConnect`: may this person open Integrations?
 */
export function channelNotice(
  channel: ChannelId,
  state: ChannelState,
  canConnect: boolean,
): ChannelNoticeText | null {
  if (state.available && !state.simulated) return null
  if (state.available) {
    return { title: "Simulated", text: SIMULATED_TEXT[channel], action: null }
  }
  const broken = state.status === "connection_error"
  return {
    title: `${NAMES[channel]} is ${broken ? "not working right now" : "not connected"}`,
    text: [state.reason, state.simulated ? SIMULATED_TEXT[channel] : null]
      .filter((sentence) => sentence !== null)
      .join(" "),
    action:
      canConnect && state.connectable
        ? broken
          ? "Check the connection"
          : CONNECT_LABELS[channel]
        : null,
  }
}
