"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import {
  Button,
  ConfirmDialog,
  ErrorState,
  Field,
  RecordHeader,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
} from "@/components/page"
import { fileTypeName } from "@/components/files/file-kind"
import { downloadFile } from "@/components/files/file-links"
import { FilePreview } from "@/components/files/file-preview"
import { FileTypeTile } from "@/components/files/file-tile"
import { refreshFiles } from "@/components/files/record-files"
import { attachment, formatBytes, type StoredFile } from "@/components/files/types"

/** File detail: header, tabbed overview/timeline, inline edit, delete. */
export default function FileDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const client = useQueryClient()
  const id = params.id
  const [file, setFile] = useState<StoredFile | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [fileName, setFileName] = useState("")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<StoredFile>(`/api/v1/files/${id}`)
      setFile(data)
      setFileName(data.fileName)
      setDescription(data.description ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this file.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (fileName.trim() === "") {
      toast({ title: "Update failed", description: "File name must not be empty." })
      return
    }
    setSaving(true)
    try {
      const updated = await apiFetch<StoredFile>(`/api/v1/files/${id}`, {
        method: "PATCH",
        body: {
          fileName: fileName.trim(),
          description: description.trim() === "" ? null : description.trim(),
        },
      })
      setFile(updated)
      toast({ title: "File updated" })
      refreshFiles(client)
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/files/${id}`, { method: "DELETE" })
      toast({ title: "File deleted", description: "You can restore it from the trash." })
      refreshFiles(client)
      router.push("/app/files")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading file"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[360px] rounded-card" />
          <Skeleton className="h-[360px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || file === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/files" label="Files" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This file does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const record = attachment(file)
  const typeName = fileTypeName(file.mimeType, file.fileName)

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/files" label="Files" className="mb-4" />

      {/* RecordHero layout, with the file-type tile in place of a monogram. */}
      <Card className="mb-4">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <FileTypeTile mimeType={file.mimeType} fileName={file.fileName} size="lg" />
          <div className="min-w-0 flex-1">
            <RecordHeader
              title={file.fileName}
              subtitle={typeName}
              status={{ label: formatBytes(file.sizeBytes), tone: "secondary" }}
            />
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-1 border-t border-border pt-4">
          <QuickAction
            label="Download"
            icon={<path d="M12 4v12M7 11l5 5 5-5M4 20h16" />}
            onClick={() => void downloadFile(file.id)}
          />
          <span className="ml-auto" />
          {access.can("delete") ? (
            <QuickAction
              label="Delete"
              icon={PAGE_ICONS.trash}
              tone="danger"
              onClick={() => setConfirmDelete(true)}
            />
          ) : null}
        </div>
      </Card>

      <DetailGrid
        main={
          <>
            {file.preview ? (
              <Card aria-labelledby="file-preview-title">
                <CardHeader id="file-preview-title" title="Preview" />
                <FilePreview
                  file={{ id: file.id, fileName: file.fileName, preview: file.preview }}
                />
              </Card>
            ) : null}
            <Card>
              <Tabs
                value={tab}
                onValueChange={setTab}
                ariaLabel="File sections"
                items={[
                  {
                    value: "overview",
                    label: "Overview",
                    content: (
                      <form onSubmit={save} className="flex flex-col gap-4 pt-1">
                        <fieldset disabled={!canUpdate} className="contents">
                          <Field label="File name" htmlFor="file-name">
                            <TextField
                              id="file-name"
                              value={fileName}
                              onChange={(e) => setFileName(e.currentTarget.value)}
                            />
                          </Field>
                          <Field label="Description" htmlFor="file-description">
                            <TextArea
                              id="file-description"
                              rows={5}
                              value={description}
                              onChange={(e) => setDescription(e.currentTarget.value)}
                            />
                          </Field>
                          <div>
                            <Button
                              type="submit"
                              disabled={saving || !canUpdate}
                              title={access.reason("update") ?? undefined}
                            >
                              {saving ? "Saving…" : "Save changes"}
                            </Button>
                          </div>
                        </fieldset>
                      </form>
                    ),
                  },
                  {
                    value: "activity",
                    label: "Activity",
                    content: (
                      <div className="pt-2">
                        <Timeline
                          items={[
                            {
                              id: "created",
                              actor: "System",
                              timestamp: new Date(file.createdAt).toLocaleString(),
                              dateTime: file.createdAt,
                              body: "File uploaded.",
                            },
                            {
                              id: "updated",
                              actor: "System",
                              timestamp: new Date(file.updatedAt).toLocaleString(),
                              dateTime: file.updatedAt,
                              body: "File last updated.",
                            },
                          ]}
                        />
                      </div>
                    ),
                  },
                ]}
              />
            </Card>
          </>
        }
        side={
          <>
            <Card aria-label="File properties">
              <CardHeader title="Properties" />
              <PropertyList
                items={[
                  { label: "Type", value: typeName },
                  {
                    label: "Size",
                    value: <span className="tabular-nums">{formatBytes(file.sizeBytes)}</span>,
                  },
                  { label: "Uploaded", value: new Date(file.createdAt).toLocaleDateString() },
                  { label: "Last updated", value: new Date(file.updatedAt).toLocaleDateString() },
                ]}
              />
              {file.description ? (
                <div className="mt-4 rounded-[16px] bg-surface-2 p-4">
                  <h3 className="text-[13px] font-semibold text-ink-primary">Description</h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-secondary">
                    {file.description}
                  </p>
                </div>
              ) : null}
            </Card>
            <Card aria-labelledby="file-record-title">
              <CardHeader id="file-record-title" title="Attached to" />
              {record ? (
                <Link
                  href={record.href}
                  className="flex items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                >
                  <span className="min-w-0">
                    <span className="block text-[12px] text-ink-muted">{record.kind}</span>
                    <span className="block truncate text-sm font-semibold text-ink-primary">
                      {record.name}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-ink-secondary">
                    →
                  </span>
                </Link>
              ) : (
                <p className="text-sm text-ink-muted">Not attached to a record.</p>
              )}
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${file.fileName}?`}
        description="It moves to the trash, where you can restore it."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
