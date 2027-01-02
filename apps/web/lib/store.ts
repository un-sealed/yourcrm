import { create } from "zustand"

type UiSlice = {
  sidebarOpen: boolean
  toggleSidebar: () => void
}

/** Client UI state (Zustand). Server state lives in TanStack Query. */
export const useUiStore = create<UiSlice>()((set) => ({
  sidebarOpen: true,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}))
