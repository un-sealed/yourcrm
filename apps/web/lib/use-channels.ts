import { apiFetch } from "./api-client"
import type { ChannelId, Channels, ChannelState } from "./channels"
import { useSharedQuery } from "./shared-query"

/** Invalidate this after connecting or disconnecting a provider. */
export const CHANNELS_QUERY_KEY = ["integration-channels"] as const

/** One request for the navigation, the palette and every channel page. */
export function useChannels() {
  return useSharedQuery({
    queryKey: CHANNELS_QUERY_KEY,
    queryFn: ({ signal }) => apiFetch<Channels>("/api/v1/integrations/channels", { signal }),
    staleTime: 60_000,
  })
}

export type ChannelAccess = {
  /** Undefined until the API has answered. */
  state: ChannelState | undefined
  /** Can something be sent through it now? False until that is known. */
  available: boolean
  /** The answer could not be loaded: offer `retry` instead of claiming anything. */
  failed: boolean
  retry: () => void
}

export function useChannel(channel: ChannelId): ChannelAccess {
  const query = useChannels()
  const state = query.data?.[channel]
  return {
    state,
    available: state?.available === true,
    failed: query.isError && state === undefined,
    retry: () => void query.refetch(),
  }
}
