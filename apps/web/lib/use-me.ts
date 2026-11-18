import { useQuery } from "@tanstack/react-query"
import { apiFetchRaw } from "./api-client"
import {
  deniedReason,
  roleCan,
  roleFromMemberships,
  type PermissionAction,
  type WorkspaceRole,
} from "./workspace-access"

export type CurrentUser = {
  name: string
  email: string
  /** Runs the software (system admin console), not just a workspace. */
  isSystemAdmin: boolean
  /** The active workspace, or null when the session has none. */
  workspaceId: string | null
  /** Role in the active workspace (owner/admin/member/viewer). */
  workspaceRole: WorkspaceRole
}

type MeResponse = {
  data: {
    user: { email: string; name?: string | null; systemRole?: string | null }
    workspaceId?: string | null
    memberships?: { workspaceId: string; role: string }[]
  }
}

/**
 * The signed-in user, shared through TanStack Query so the topbar chip and
 * the dashboard greeting make one request between them. `null` means
 * "not signed in" (the API answered 401), distinct from still loading.
 */
export function useCurrentUser() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async ({ signal }): Promise<CurrentUser | null> => {
      try {
        const res = await apiFetchRaw<MeResponse>("/api/v1/auth/me", { signal })
        return {
          name: res.data.user.name ?? res.data.user.email,
          email: res.data.user.email,
          isSystemAdmin: res.data.user.systemRole === "system_admin",
          workspaceId: res.data.workspaceId ?? null,
          workspaceRole: roleFromMemberships(res.data.memberships, res.data.workspaceId),
        }
      } catch {
        return null
      }
    },
    staleTime: 5 * 60_000,
  })
}

export type WorkspaceAccess = {
  /** False until `/auth/me` has answered; gate pages on it to avoid a flash. */
  ready: boolean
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
  const ready = !me.isPending
  return {
    ready,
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
