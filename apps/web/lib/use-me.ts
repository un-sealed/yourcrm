import { useQuery } from "@tanstack/react-query"
import { ApiError, apiFetchRaw } from "./api-client"
import { CURRENT_USER_PATH } from "./session-expiry"
import { useHydrated } from "./use-hydrated"
import {
  deniedReason,
  roleCan,
  roleFromMemberships,
  type PermissionAction,
  type WorkspaceRole,
} from "./workspace-access"

export type CurrentUser = {
  id: string
  name: string
  email: string
  /** Runs the software (system admin console), not just a workspace. */
  isSystemAdmin: boolean
  /** The active workspace, or null when the session has none. */
  workspaceId: string | null
  /** Role in the active workspace (owner/admin/member/viewer). */
  workspaceRole: WorkspaceRole
  workspaceCount: number
  /** The address is not confirmed yet, and this installation can send the link for it. */
  needsEmailConfirmation: boolean
  canCreateWorkspace: boolean
}

type MeResponse = {
  data: {
    user: { id: string; email: string; name?: string | null; systemRole?: string | null }
    workspaceId?: string | null
    memberships?: { workspaceId: string; role: string }[]
    needsEmailConfirmation?: boolean
    canCreateWorkspace?: boolean
  }
}

export const CURRENT_USER_KEY = ["me"] as const

/**
 * The signed-in user, shared through TanStack Query so the topbar chip and
 * the dashboard greeting make one request between them. `null` means
 * "not signed in" (the API answered 401), distinct from still loading and from
 * an error: an API that cannot be reached says nothing about the person.
 */
export function useCurrentUser() {
  // Until then this is a query nobody has asked yet, which is what the server rendered.
  const hydrated = useHydrated()
  return useQuery({
    queryKey: hydrated ? CURRENT_USER_KEY : ["me-before-hydration"],
    enabled: hydrated,
    queryFn: async ({ signal }): Promise<CurrentUser | null> => {
      try {
        const res = await apiFetchRaw<MeResponse>(CURRENT_USER_PATH, { signal })
        return {
          id: res.data.user.id,
          name: res.data.user.name ?? res.data.user.email,
          email: res.data.user.email,
          isSystemAdmin: res.data.user.systemRole === "system_admin",
          workspaceId: res.data.workspaceId ?? null,
          workspaceRole: roleFromMemberships(res.data.memberships, res.data.workspaceId),
          workspaceCount: res.data.memberships?.length ?? 0,
          needsEmailConfirmation: res.data.needsEmailConfirmation === true,
          canCreateWorkspace: res.data.canCreateWorkspace === true,
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    staleTime: 5 * 60_000,
    // The link in the mail opens in another tab. Back in this one, the reminder has to be gone.
    refetchOnWindowFocus: (query) =>
      query.state.data?.needsEmailConfirmation === true ? "always" : false,
  })
}

export type WorkspaceAccess = {
  /** False until `/auth/me` has answered; gate pages on it to avoid a flash. */
  ready: boolean
  /** `/auth/me` could not be loaded: offer `retry`, don't claim access is missing. */
  failed: boolean
  retry: () => void
  role: WorkspaceRole
  isSystemAdmin: boolean
  /** Would the API allow this action for the caller's workspace role? */
  can: (action: PermissionAction) => boolean
  /** Why `action` is unavailable (for a disabled control's title), or null. */
  reason: (action: PermissionAction) => string | null
}

/**
 * The caller's workspace role plus `can()` / `reason()` answered by the
 * shared foundation policy. Shares the `["me"]` query, so it costs no extra
 * request. While loading, `can()` is false — controls appear once known
 * rather than appearing and then vanishing.
 */
export function useWorkspaceAccess(): WorkspaceAccess {
  const me = useCurrentUser()
  const role: WorkspaceRole = me.data?.workspaceRole ?? "viewer"
  const ready = me.data !== undefined
  return {
    ready,
    failed: me.isError && !ready,
    retry: () => void me.refetch(),
    role,
    isSystemAdmin: me.data?.isSystemAdmin === true,
    can: (action) => ready && roleCan(role, action),
    reason: (action) => (ready ? deniedReason(role, action) : null),
  }
}

/** First word of a display name, for greetings ("Demo Admin" -> "Demo"). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

/** Time-of-day greeting for a local hour (0–23). */
export function greetingFor(hour: number): string {
  if (hour < 5) return "Good evening"
  if (hour < 12) return "Good morning"
  if (hour < 18) return "Good afternoon"
  return "Good evening"
}
