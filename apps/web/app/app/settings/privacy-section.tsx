"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  TextArea,
  TextField,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { Card, CardHeader, FormCard, FormSection } from "@/components/page"
import { CodeBlock, InsetRow, Notice } from "./admin-kit"
import {
  dataRequestStatusLabel,
  dataRequestStatusTone,
  formatSettingsTimestamp,
  type DataRequest,
  type Paginated,
} from "./types"

/**
 * Data & privacy (spec 40, P0): GDPR/DPDP export and deletion requests.
 *
 * Two deliberate properties are visible to the admin here:
 *
 *  - An export is ASSEMBLED ON DEMAND. The request row stores ids only, so
 *    answering a subject access request never leaves a second copy of the
 *    person's data lying in the database.
 *  - A deletion SOFT-DELETES. The record disappears from the product and the
 *    request is kept as proof; the irreversible purge waits for a retention
 *    policy, and the UI says so rather than implying the data is gone.
 */

type ExportPayload = {
  requestId: string
  subjectId: string
  generatedAt: string
  record: Record<string, unknown>
}

export function PrivacySection() {
  const [requests, setRequests] = useState<DataRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState<"export" | "deletion">("export")
  const [subjectId, setSubjectId] = useState("")
  const [reason, setReason] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [payload, setPayload] = useState<ExportPayload | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const page = await apiFetchRaw<Paginated<DataRequest>>(
        "/api/v1/settings/data-requests?limit=50",
      )
      setRequests(page.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load data requests.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const submit = async () => {
    setBusy(true)
    setActionError(null)
    try {
      await apiFetch<DataRequest>("/api/v1/settings/data-requests", {
        method: "POST",
        body: {
          kind,
          subjectType: "person",
          subjectId: subjectId.trim(),
          reason: reason.trim() === "" ? null : reason.trim(),
        },
      })
      setSubjectId("")
      setReason("")
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "That request could not be recorded.")
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  const download = async (request: DataRequest) => {
    setBusy(true)
    setActionError(null)
    try {
      setPayload(
        await apiFetch<ExportPayload>(`/api/v1/settings/data-requests/${request.id}/export`, {
          method: "POST",
        }),
      )
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The export could not be assembled.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        aria-label="New data request"
        onSubmit={(e) => {
          e.preventDefault()
          setConfirming(true)
        }}
      >
        <FormCard>
          <FormSection
            title="New data request"
            description="Record a GDPR/DPDP subject access or erasure request for a person. Erasure soft-deletes the record immediately; the permanent purge follows your retention policy."
          >
            <div className="grid gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
              <Field label="Request type" htmlFor="request-kind">
                <Select
                  id="request-kind"
                  value={kind}
                  options={[
                    { value: "export", label: "Export (access)" },
                    { value: "deletion", label: "Deletion (erasure)" },
                  ]}
                  onChange={(e) =>
                    setKind(e.currentTarget.value === "deletion" ? "deletion" : "export")
                  }
                />
              </Field>
              <Field label="Person id" htmlFor="request-subject" required>
                <TextField
                  id="request-subject"
                  required
                  value={subjectId}
                  placeholder="00000000-0000-4000-8000-000000000000"
                  onChange={(e) => setSubjectId(e.currentTarget.value)}
                />
              </Field>
            </div>
            <Field label="Reason" htmlFor="request-reason" hint="Stored with the request record.">
              <TextArea
                id="request-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.currentTarget.value)}
              />
            </Field>
            {actionError !== null ? <Notice tone="error">{actionError}</Notice> : null}
            <div className="flex justify-end">
              <Button type="submit" disabled={busy || subjectId.trim() === ""}>
                Record request
              </Button>
            </div>
          </FormSection>
        </FormCard>
      </form>

      {payload !== null ? (
        <Card aria-labelledby="privacy-export-heading">
          <CardHeader
            id="privacy-export-heading"
            title={`Export for ${payload.subjectId}`}
            subtitle={`Assembled ${formatSettingsTimestamp(payload.generatedAt)} — not stored anywhere.`}
            action={
              <Button size="sm" variant="ghost" onClick={() => setPayload(null)}>
                Dismiss
              </Button>
            }
          />
          <CodeBlock className="max-h-80">{JSON.stringify(payload.record, null, 2)}</CodeBlock>
        </Card>
      ) : null}

      <Card aria-labelledby="privacy-list-heading">
        <CardHeader
          id="privacy-list-heading"
          title="Requests"
          subtitle="Every export and erasure request, kept as compliance evidence."
        />
        {loading ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading data requests">
            <Skeleton className="h-[64px] w-full rounded-[16px]" />
            <Skeleton className="h-[64px] w-full rounded-[16px]" />
          </div>
        ) : error !== null ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : requests.length === 0 ? (
          <EmptyState
            title="No data requests yet"
            description="Export and deletion requests are recorded here for your compliance evidence."
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {requests.map((request) => (
              <InsetRow key={request.id}>
                <div className="min-w-0">
                  <div className="break-all font-semibold text-ink-primary">
                    {request.kind === "export" ? "Export" : "Deletion"} · {request.subjectType}{" "}
                    {request.subjectId}
                  </div>
                  <div className="text-xs text-ink-muted">
                    requested {formatSettingsTimestamp(request.createdAt)}
                    {request.reason === null ? "" : ` · ${request.reason}`}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={dataRequestStatusTone(request.status)}>
                    {dataRequestStatusLabel(request.status)}
                  </Badge>
                  {request.kind === "export" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void download(request)}
                    >
                      Assemble export
                    </Button>
                  ) : null}
                </div>
              </InsetRow>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={kind === "deletion" ? "Record an erasure request?" : "Record an export request?"}
        description={
          kind === "deletion"
            ? "The person record is soft-deleted immediately and hidden from the product. The request is kept as evidence; the permanent purge happens under your retention policy."
            : "The request is recorded now. The export itself is assembled on demand and is never stored."
        }
        confirmLabel={kind === "deletion" ? "Soft-delete and record" : "Record request"}
        danger={kind === "deletion"}
        loading={busy}
        onConfirm={() => void submit()}
      />
    </div>
  )
}
