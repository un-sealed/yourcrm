"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Button, ConfirmDialog, ErrorState, RecordHeader, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { RecordSkeleton } from "../../../_components/skeletons"
import { CustomRecordFields } from "../../../record-fields"
import { formatCustomFieldValue, type CustomObjectRecordDetail } from "../../../types"
import {
  missingRequiredFields,
  toApiValues,
  toFormState,
  type CustomFieldFormValue,
  type CustomObjectFormState,
} from "../../../values"

/**
 * Generic record detail: header, the object's own fields as an editable
 * form, plus any values left behind by fields that were removed — shown
 * read-only so it is visible that deleting a definition hid data rather
 * than destroying it.
 */
export default function CustomObjectRecordPage() {
  const params = useParams<{ slug: string; id: string }>()
  const router = useRouter()
  const { slug, id } = params
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")

  const [detail, setDetail] = useState<CustomObjectRecordDetail | null>(null)
  const [values, setValues] = useState<CustomObjectFormState>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useUnsavedGuard(dirty && !saving)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<CustomObjectRecordDetail>(
        `/api/v1/custom-objects/${slug}/records/${id}`,
      )
      setDetail(data)
      setValues(toFormState(data.fields, data.fieldValues))
      setDirty(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this record.")
    } finally {
      setLoading(false)
    }
  }, [slug, id])

  useEffect(() => {
    void load()
  }, [load])

  const change = (key: string, value: CustomFieldFormValue) => {
    setDirty(true)
    setValues((prev) => ({ ...prev, [key]: value }))
  }

  const save = async (e: React.FormEvent) => {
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
      await apiFetch(`/api/v1/custom-objects/${slug}/records/${id}`, {
        method: "PATCH",
        body: { values: toApiValues(detail.fields, values) },
      })
      toast({ title: "Saved", description: `${detail.object.name} updated.` })
      await load()
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not save the record.")
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    setDeleting(true)
    try {
      await apiFetchRaw(`/api/v1/custom-objects/${slug}/records/${id}`, { method: "DELETE" })
      toast({ title: "Deleted", description: "The record moved to trash." })
      router.push(`/app/custom-objects/${slug}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the record.")
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  if (error !== null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href={`/app/custom-objects/${slug}`} label="Back" className="mb-4" />
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  if (loading || detail === null) {
    return (
      <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading record">
        <RecordSkeleton />
      </div>
    )
  }

  const liveKeys = new Set(detail.fields.map((field) => field.key))
  const orphaned = Object.entries(detail.fieldValues).filter(([key]) => !liveKeys.has(key))

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink
        href={`/app/custom-objects/${slug}`}
        label={detail.object.pluralName}
        className="mb-4"
      />

      <RecordHero
        name={detail.displayName}
        actions={
          <>
            <span className="ml-auto" />
            {canDelete ? (
              <QuickAction
                label="Delete"
                icon={PAGE_ICONS.trash}
                tone="danger"
                onClick={() => setConfirmDelete(true)}
              />
            ) : null}
          </>
        }
      >
        <RecordHeader title={detail.displayName} subtitle={detail.object.name} />
      </RecordHero>

      <DetailGrid
        main={
          <Card aria-labelledby="record-fields-title">
            <CardHeader
              id="record-fields-title"
              title="Details"
              subtitle={`Fields defined on ${detail.object.name.toLowerCase()}.`}
            />
            <form onSubmit={save} className="flex flex-col gap-4">
              <CustomRecordFields
                fields={detail.fields}
                values={values}
                onChange={change}
                disabled={saving || !canUpdate}
              />
              {formError !== null ? (
                <p
                  role="alert"
                  className="rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
                >
                  {formError}
                </p>
              ) : null}
              {canUpdate ? (
                <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!dirty}
                    onClick={() => void load()}
                  >
                    Reset
                  </Button>
                  <Button type="submit" disabled={saving || !dirty}>
                    {saving ? "Saving…" : "Save changes"}
                  </Button>
                </div>
              ) : null}
            </form>
          </Card>
        }
        side={
          <>
            <Card aria-labelledby="record-about-title">
              <CardHeader id="record-about-title" title="About" />
              <PropertyList
                items={[
                  {
                    label: "Object",
                    value: (
                      <Link
                        href={`/app/custom-objects/${slug}`}
                        className="text-ink-primary hover:underline"
                      >
                        {detail.object.name}
                      </Link>
                    ),
                  },
                  {
                    label: "Fields",
                    value: <span className="tabular-nums">{detail.fields.length}</span>,
                  },
                  { label: "Created", value: new Date(detail.createdAt).toLocaleDateString() },
                  {
                    label: "Last updated",
                    value: new Date(detail.updatedAt).toLocaleDateString(),
                  },
                ]}
              />
            </Card>
            {orphaned.length > 0 ? (
              <Card aria-labelledby="archived-fields-title">
                <CardHeader
                  id="archived-fields-title"
                  title="Archived fields"
                  subtitle="These values belong to fields that were removed. They are kept and reappear if the field is restored."
                />
                <PropertyList
                  items={orphaned.map(([key, value]) => ({
                    key,
                    label: <code className="font-mono text-[12px]">{key}</code>,
                    value: formatCustomFieldValue(
                      {
                        id: key,
                        objectType: detail.object.slug,
                        key,
                        label: key,
                        fieldType: "text",
                        options: null,
                        defaultValue: null,
                        required: false,
                        displayOrder: 0,
                      },
                      value,
                    ),
                  }))}
                />
              </Card>
            ) : null}
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${detail.displayName}?`}
        description="It moves to trash and can be restored through the API."
        confirmLabel="Delete"
        danger
        loading={deleting}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
