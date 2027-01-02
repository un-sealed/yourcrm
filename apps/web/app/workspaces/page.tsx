import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { WorkspaceChooser } from "./workspace-chooser"

export const metadata: Metadata = { title: "Your workspaces", robots: NOT_INDEXED }

export default function WorkspacesPage() {
  return <WorkspaceChooser />
}
