import { useQuery } from "@tanstack/react-query"
import { apiFetch } from "./api-client"
import { useSharedQuery } from "./shared-query"
import type { WaxUsage } from "./wax"

/**
 * `GET /api/v1/ai/provider`. The provider and the model are null unless the
 * viewer is a system admin.
 */
export type WaxStatus = {
  configured: boolean
  providerId: string | null
  model: string | null
  tools: { name: string; description: string }[]
}

/** Invalidate this after connecting, switching or removing an AI provider. */
export const WAX_QUERY_KEY = ["wax-status"] as const

/** One request for the navigation, the dashboard and every page that can ask Wax. */
export function useWax(): {
  /** Undefined until the API has answered, and when it could not. */
  status: WaxStatus | undefined
  /** True only when the API said so: an unknown state hides nothing. */
  notSetUp: boolean
} {
  const query = useSharedQuery({
    queryKey: WAX_QUERY_KEY,
    queryFn: ({ signal }) => apiFetch<WaxStatus>("/api/v1/ai/provider", { signal }),
    staleTime: 60_000,
  })
  return { status: query.data, notSetUp: query.data?.configured === false }
}

/** Invalidate this after Wax has answered, because every answer uses some of the allowance. */
export const WAX_USAGE_QUERY_KEY = ["wax-usage"] as const

/** `enabled`: the API refuses everybody but workspace owners and admins. */
export function useWaxUsage(enabled: boolean) {
  return useQuery({
    queryKey: WAX_USAGE_QUERY_KEY,
    queryFn: ({ signal }) => apiFetch<WaxUsage>("/api/v1/ai/usage", { signal }),
    enabled,
    staleTime: 30_000,
  })
}
