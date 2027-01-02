"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { Button, ConfirmDialog } from "@unsealed-crm/ui"
import { FormSection } from "@/components/page"
import { useWorkspaceProfile } from "@/components/use-nav-data"
import { apiFetch } from "@/lib/api-client"
import { WORKSPACES_PATH } from "@/lib/next-path"
import { announceSessionChange } from "@/lib/page-session"
import { problemText } from "@/lib/problem-text"
import { leavePage } from "@/lib/session-expiry"
import { Notice } from "../admin-kit"

/** Leaving the workspace. The account stays, for other workspaces and later invitations. */
export function LeaveSection() {
  const name = useWorkspaceProfile().data?.name ?? "this workspace"
  const [asking, setAsking] = useState(false)
  const leave = useMutation({
    mutationFn: () => apiFetch("/api/v1/settings/members/leave", { method: "POST" }),
    onSuccess: () => {
      announceSessionChange()
      leavePage(WORKSPACES_PATH)
    },
    onError: () => setAsking(false),
  })
  return (
    <FormSection
      title="Leave workspace"
      description="You lose access to its records. Your account stays."
    >
      {leave.isError ? <Notice tone="error">{problemText(leave.error)}</Notice> : null}
      <div>
        <Button variant="outline" onClick={() => setAsking(true)}>
          Leave {name}
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Leave ${name}?`}
        description="You lose access at once. Your records stay in the workspace. API keys you made and invitations you sent stop working. To come back, somebody has to invite you again."
        confirmLabel="Leave"
        danger
        loading={leave.isPending || leave.isSuccess}
        onConfirm={() => leave.mutate()}
      />
    </FormSection>
  )
}
