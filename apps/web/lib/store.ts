import { create } from "zustand"

type WorkspaceSlice = {
  workspaceId: string | null
  workspaceName: string
  setWorkspace: (id: string, name: string) => void
}

type UiSlice = {
  sidebarOpen: boolean
  toggleSidebar: () => void
}

/** Client UI state (Zustand). Server state lives in TanStack Query. */
export const useWorkspaceStore = create<WorkspaceSlice>()((set) => ({
  workspaceId: null,
  workspaceName: "Select workspace",
  setWorkspace: (workspaceId, workspaceName) => set({ workspaceId, workspaceName }),
}))

export const useUiStore = create<UiSlice>()((set) => ({
  sidebarOpen: true,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}))
