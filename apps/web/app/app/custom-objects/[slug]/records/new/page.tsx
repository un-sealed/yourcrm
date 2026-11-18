"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { Button, ErrorState, Skeleton, toast } from "@unsealed-crm/ui"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { ApiError, apiFetch } from "@/lib/api-client"
import {
  BackLink,
  Card,
  FormActions,
  FormCard,
  FormPage,
  FormSection,
  PageHeader,
} from "@/components/page"
import { CustomRecordFields } from "../../../record-fields"
import type { CustomObjectDetail, CustomObjectRecord } from "../../../types"
import {
  emptyFormState,
  missingRequiredFields,
  toApiValues,
  type CustomFieldFormValue,
  type CustomObjectFormState,
} from "../../../values"

/** Create a record of a custom object, with controls built from its fields. */
export default function NewCustomObjectRecordPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New record" eyebrow="Custom objects">
      <NewCustomObjectRecordForm />
    </RequireWorkspaceAccess>
  )
}

function NewCustomObjectRecordForm() {
  const params = useParams<{ slug: string }>()
  const router = useRouter()
  const slug = params.slug

  const [detail, setDetail] = useState<CustomObjectDetail | null>(null)
  const [values, setValues] = useState<CustomObjectFormState>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  useUnsavedGuard(dirty && !saving)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<CustomObjectDetail>(`/api/v1/custom-objects/${slug}`)
      setDetail(data)
      setValues(emptyFormState(data.fields))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this object.")
    } finally {
      setLoading(false)
    }
  }, [slug])

  useEffect(() => {
    void load()
  }, [load])

  const change = (key: string, value: CustomFieldFormValue) => {
    setDirty(true)
    setValues((prev) => ({ ...prev, [key]: value }))
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!detail) return
    const missing = missingRequiredFields(detail.fields, values)
    if (missing.length > 0) {
      setFormError(`Required: ${missing.join(", ")}.`)
      return
    }
    setFormError(null)
    setSaving(true)
    try {
      const record = await apiFetch<CustomObjectRecord>(`/api/v1/custom-objects/${slug}/records`, {
        method: "POST",
        body: { values: toApiValues(detail.fields, values) },
      })
      setDirty(false)
      toast({ title: `${detail.name} created`, description: record.displayName })
      router.push(`/app/custom-objects/${slug}/records/${record.id}`)
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not create the record.")
      setSaving(false)
    }
  }

  if (error !== null) {
    return (
      <FormPage>
        <BackLink href={`/app/custom-objects/${slug}`} label="Back" className="mb-4" />
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </FormPage>
    )
  }

  if (loading || detail === null) {
    return (
      <FormPage aria-busy="true" aria-label="Loading form">
        <Skeleton className="mb-3 h-8 w-28 rounded-pill" />
        <div className="flex flex-col gap-2 pb-5 pt-1">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-[320px] w-full rounded-card" />
      </FormPage>
    )
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: `/app/custom-objects/${slug}`, label: detail.pluralName }}
        eyebrow="Custom object"
        title={`New ${detail.name.toLowerCase()}`}
        description={
          detail.description ?? `Fill in the fields defined on ${detail.name.toLowerCase()}.`
        }
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection
            title="Details"
            description={`The fields defined on ${detail.name.toLowerCase()}. Required ones are marked.`}
          >
            <CustomRecordFields fields={detail.fields} values={values} onChange={change} />
            {formError !== null ? (
              <p
                role="alert"
                className="rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
              >
                {formError}
              </p>
            ) : null}
          </FormSection>
        </FormCard>
        <FormActions>
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push(`/app/custom-objects/${slug}`)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving || detail.fields.length === 0}>
            {saving ? "Saving…" : `Create ${detail.name.toLowerCase()}`}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}
