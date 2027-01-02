import type { IntegrationCapability } from "@unsealed-crm/integrations"
import type { IntegrationConnectionRecord, IntegrationProviderPort } from "./types"

/**
 * Whether people can use a channel right now.
 *
 * The app asks before it offers a button: a call or a message that nobody
 * can deliver must be hidden or explained, not fail after the click.
 */

export const INTEGRATION_CHANNELS = ["email", "calling", "whatsapp"] as const

export type IntegrationChannel = (typeof INTEGRATION_CHANNELS)[number]

/**
 * - `ready`: a connection works.
 * - `not_connected`: a provider exists, but this workspace has not connected one.
 * - `connection_error`: it was connected, and the provider refuses it now.
 * - `not_offered`: this server has no provider for it, so connecting is impossible.
 */
export type IntegrationChannelStatus =
  | "ready"
  | "not_connected"
  | "connection_error"
  | "not_offered"

export type IntegrationChannelState = {
  available: boolean
  status: IntegrationChannelStatus
  /** One sentence for everybody in the workspace. Null when the channel is available. */
  reason: string | null
  /** Development only: what is sent here is written down and never delivered. */
  simulated: boolean
  /** An admin can connect a provider for it. */
  connectable: boolean
}

export type IntegrationChannels = Record<IntegrationChannel, IntegrationChannelState>

/** What a provider must be able to do to serve the channel. */
const CHANNEL_CAPABILITY: Record<IntegrationChannel, IntegrationCapability> = {
  email: "email.send",
  calling: "calling.place",
  // The only messaging providers are WhatsApp ones. SMS will need a
  // capability of its own, or it would switch WhatsApp on.
  whatsapp: "messaging.send",
}

const CHANNEL_REASONS: Record<
  IntegrationChannel,
  Record<Exclude<IntegrationChannelStatus, "ready">, string>
> = {
  email: {
    not_connected:
      "No email account is connected yet. An admin can connect one under Integrations.",
    connection_error:
      "The email account stopped working. An admin can check it under Integrations.",
    not_offered: "Email is not available yet.",
  },
  calling: {
    not_connected:
      "No phone service is connected yet. An admin can connect one under Integrations.",
    connection_error:
      "The phone service stopped working. An admin can check it under Integrations.",
    not_offered: "Calling is not available yet. You can still log your calls.",
  },
  whatsapp: {
    not_connected: "WhatsApp is not connected yet. An admin can connect it under Integrations.",
    connection_error: "WhatsApp stopped working. An admin can check it under Integrations.",
    not_offered: "WhatsApp is not available yet.",
  },
}

export function integrationChannelReason(
  channel: IntegrationChannel,
  status: Exclude<IntegrationChannelStatus, "ready">,
): string {
  return CHANNEL_REASONS[channel][status]
}

/**
 * The connection a channel uses when nobody names one: the first connected
 * one, and a real one before a simulated one.
 */
export function pickIntegrationConnection<C extends { providerId: string; status: string }>(
  connections: readonly C[],
  providers: ReadonlyMap<string, Pick<IntegrationProviderPort, "simulated">>,
): C | null {
  const usable = connections.filter(
    (connection) => connection.status === "connected" && providers.has(connection.providerId),
  )
  return (
    usable.find((connection) => !providers.get(connection.providerId)?.simulated) ??
    usable[0] ??
    null
  )
}

export function integrationChannels(
  providers: readonly IntegrationProviderPort[],
  connections: readonly IntegrationConnectionRecord[],
): IntegrationChannels {
  const stateOf = (channel: IntegrationChannel): IntegrationChannelState => {
    const able = new Map(
      providers
        .filter((provider) => provider.capabilities.includes(CHANNEL_CAPABILITY[channel]))
        .map((provider) => [provider.id, provider]),
    )
    const unavailable = (status: Exclude<IntegrationChannelStatus, "ready">) => ({
      available: false,
      status,
      reason: integrationChannelReason(channel, status),
      simulated: able.size > 0 && [...able.values()].every((provider) => provider.simulated),
      connectable: able.size > 0,
    })
    if (able.size === 0) return unavailable("not_offered")

    const used = pickIntegrationConnection(connections, able)
    if (used) {
      return {
        available: true,
        status: "ready",
        reason: null,
        simulated: able.get(used.providerId)?.simulated === true,
        connectable: true,
      }
    }
    // A first attempt that failed also leaves an `error` row. It never
    // worked, so for everybody else the channel is simply not connected.
    const broken = connections.some(
      (connection) =>
        connection.status === "error" &&
        able.has(connection.providerId) &&
        Boolean(connection.connectedAt),
    )
    return unavailable(broken ? "connection_error" : "not_connected")
  }
  return {
    email: stateOf("email"),
    calling: stateOf("calling"),
    whatsapp: stateOf("whatsapp"),
  }
}
