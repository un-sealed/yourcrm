"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button, ErrorState, buttonVariants } from "@unsealed-crm/ui"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { Card, FormActions, FormPage, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { emptyWorkflowAction, type Workflow, type WorkflowCatalogue } from "../types"
import {
  isWorkflowDraftValid,
  toWorkflowPayload,
  WorkflowEditor,
  type WorkflowDraft,
} from "../workflow-editor"

const BLANK: WorkflowDraft = {
  name: "",
  description: "",
  triggerEvent: "",
  conditions: null,
  actions: [emptyWorkflowAction("create_task")],
}

/** Create an automation. It is always saved disabled — enable it after review. */
export default function NewAutomationPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New automation" eyebrow="Automation">
      <NewAutomationForm />
    </RequireWorkspaceAccess>
  )
}

function NewAutomationForm() {
  const router = useRouter()
  const [draft, setDraft] = useState<WorkflowDraft>(BLANK)
  const [catalogue, setCatalogue] = useState<WorkflowCatalogue | null>(null)
  const [catalogueError, setCatalogueError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    apiFetch<WorkflowCatalogue>("/api/v1/automation/catalogue")
      .then(setCatalogue)
      .catch((err: unknown) =>
        setCatalogueError(
          err instanceof ApiError ? err.message : "Could not load the trigger catalogue.",
        ),
      )
  }, [])

  // Guard against losing a half-written automation on navigation.
  useEffect(() => {
    const dirty = draft.name !== "" || draft.triggerEvent !== ""
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [draft])

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const created = await apiFetch<Workflow>("/api/v1/automation", {
        method: "POST",
        body: toWorkflowPayload(draft),
      })
      router.push(`/app/automation/${created.id}`)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.code === "FORBIDDEN"
            ? "You do not have permission to create automations."
            : err.message
          : "Could not save that automation.",
      )
      setSaving(false)
    }
  }

  const header = (
    <PageHeader
      back={{ href: "/app/automation", label: "Automations" }}
      eyebrow="Automate & AI"
      title="New automation"
      description="Saved disabled — review it, then enable it when you are happy."
    />
  )

  if (catalogueError !== null) {
    return (
      <FormPage>
        {header}
        <Card>
          <ErrorState message={catalogueError} onRetry={() => window.location.reload()} />
        </Card>
      </FormPage>
    )
  }

  return (
    <FormPage>
      {header}

      <div>
        <WorkflowEditor draft={draft} catalogue={catalogue} disabled={saving} onChange={setDraft} />

        {error !== null ? (
          <p role="alert" className="mt-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm text-bad">
            {error}
          </p>
        ) : null}

        <FormActions>
          <Link href="/app/automation" className={buttonVariants({ variant: "ghost" })}>
            Cancel
          </Link>
          <Button
            disabled={saving || !isWorkflowDraftValid(draft, catalogue)}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save automation"}
          </Button>
        </FormActions>
      </div>
    </FormPage>
  )
}
