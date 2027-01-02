import { useQuery } from "@tanstack/react-query"
import { apiFetch } from "@/lib/api-client"

/** The signed-in person's own account, as `/api/v1/auth` answers it. */
export type Account = {
  email: string
  name: string | null
  emailVerified: boolean
  /** An address that waits to be confirmed from a link we sent there. */
  pendingEmail: string | null
  twoStep: { on: boolean; recoveryCodesLeft: number }
}

export type SignedInDevice = {
  id: string
  device: string
  createdAt: string
  lastUsedAt: string
  /** The one this page is open on. */
  current: boolean
}

export const ACCOUNT_KEY = ["account"] as const
export const DEVICES_KEY = ["account-devices"] as const

export function useAccount() {
  return useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: ({ signal }) => apiFetch<Account>("/api/v1/auth/account", { signal }),
    // The link for a new address opens in another tab. Back in this one, it has to show.
    refetchOnWindowFocus: "always",
  })
}

export function useDevices() {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: ({ signal }) => apiFetch<SignedInDevice[]>("/api/v1/auth/sessions", { signal }),
  })
}
