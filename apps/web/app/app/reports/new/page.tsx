"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button, ErrorState, Skeleton, toast } from "@unsealed-crm/ui"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { BackLink, Card, FormActions, FormCard, FormPage, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { ReportBuilder, draftToBody, emptyDraft, type ReportDraft } from "../report-builder"
import type { Report, ReportObjectCatalogEntry } from "../types"

/** Create a report: name + object first, everything else progressive. */
export default function NewReportPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New report" eyebrow="Reports">
      <NewReportForm />
    </RequireWorkspaceAccess>
  )
}

function NewReportForm() {
  const router = useRouter()
  const [catalogue, setCatalogue] = useState<ReportObjectCatalogEntry[] | null>(null)
  const [draft, setDraft] = useState<ReportDraft>(() => emptyDraft())
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty = draft.name !== "" || draft.objectType !== "" || draft.filter.children.length > 0
  useUnsavedGuard(dirty && !saving)

  const loadCatalogue = () => {
    setLoadError(null)
    apiFetch<ReportObjectCatalogEntry[]>("/api/v1/reports/objects")
      .then(setCatalogue)
      .catch((err: unknown) => {
        setLoadError(err instanceof ApiError ? err.message : "Could not load reportable objects.")
      })
  }

  useEffect(loadCatalogue, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (draft.name.trim() === "") {
      setError("A report name is required.")
      return
    }
    if (draft.objectType === "") {
      setError("Choose what this report reads.")
      return
    }
    setError(null)
    setSaving(true)
    try {
      const report = await apiFetch<Report>("/api/v1/reports", {
        method: "POST",
        body: draftToBody(draft),
      })
      toast({ title: "Report created", description: `${draft.name.trim()} is ready to run.` })
      router.push(`/app/reports/${report.id}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the report.")
      setSaving(false)
    }
  }

  if (loadError !== null) {
    return (
      <FormPage>
        <BackLink href="/app/reports" label="Reports" className="mb-4" />
        <Card>
          <ErrorState message={loadError} onRetry={loadCatalogue} />
        </Card>
      </FormPage>
    )
  }

  if (catalogue === null) {
    return (
      <div
        className="mx-auto flex w-full max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading report builder"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-[520px] w-full rounded-card" />
      </div>
    )
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/reports", label: "Reports" }}
        title="New report"
        description="Name it and pick an object to read. Filters, metrics and sorting are optional."
      />
      <form onSubmit={submit}>
        <FormCard>
          <ReportBuilder catalogue={catalogue} value={draft} onChange={setDraft} />
        </FormCard>
        {error !== null ? (
          <p
            role="alert"
            className="mt-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
          >
            {error}
          </p>
        ) : null}
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/reports")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create report"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}
