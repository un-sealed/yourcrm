import { SignedInOnly } from "@/components/signed-in-only"

export default function WorkspacesLayout({ children }: { children: React.ReactNode }) {
  return <SignedInOnly needsWorkspace={false}>{children}</SignedInOnly>
}
