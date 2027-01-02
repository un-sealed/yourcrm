import { useQuery } from "@tanstack/react-query"
import { apiFetch } from "./api-client"
import { HOME_PATH } from "./next-path"
import { announceSessionChange } from "./page-session"
import { leavePage } from "./session-expiry"
import type { WorkspaceRole } from "./workspace-access"

/** The workspaces of the signed-in person, and moving between them. */
export type WorkspaceSummary = {
  id: string
  name: string
  logoUrl: string | null
  role: WorkspaceRole
  /** The session is in this one. */
  current: boolean
}

export function useWorkspaces() {
  return useQuery({
    queryKey: ["workspaces"],
    queryFn: ({ signal }) => apiFetch<WorkspaceSummary[]>("/api/v1/auth/workspaces", { signal }),
  })
}

export async function openWorkspace(workspaceId: string): Promise<void> {
  await apiFetch("/api/v1/auth/workspaces/switch", { method: "POST", body: { workspaceId } })
  enterWorkspace()
}

export async function createWorkspace(name: string): Promise<void> {
  await apiFetch("/api/v1/auth/workspaces", { method: "POST", body: { name } })
  enterWorkspace()
}

/** The session is in another workspace now. Every tab starts afresh, this one included. */
function enterWorkspace(): void {
  announceSessionChange()
  leavePage(HOME_PATH)
}
