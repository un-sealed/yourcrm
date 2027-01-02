import type { Metadata } from "next"
import { WorkspaceChooser } from "./workspace-chooser"

export const metadata: Metadata = { title: "Your workspaces · Unsealed CRM" }

export default function WorkspacesPage() {
  return <WorkspaceChooser />
}
