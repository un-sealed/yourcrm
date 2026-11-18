"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Button,
  ConfirmDialog,
  EmptyState,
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
} from "@/components/page"
import { FileTypeTile } from "../_components/file-tile"
import { formatBytes, subjectHref, subjectLabel, type FileItem } from "../_components/types"

/** File detail: header, tabbed overview/timeline, inline edit, delete. */
export default function FileDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [file, setFile] = useState<FileItem | null>(null)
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
      const data = await apiFetch<FileItem>(`/api/v1/files/${id}`)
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
      const updated = await apiFetch<FileItem>(`/api/v1/files/${id}`, {
        method: "PATCH",
        body: {
          fileName: fileName.trim(),
          description: description.trim() === "" ? null : description.trim(),
        },
      })
      setFile(updated)
      toast({ title: "File updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const download = async () => {
    try {
      const data = await apiFetch<{ downloadUrl: string }>(`/api/v1/files/${id}/download-url`)
      window.location.assign(data.downloadUrl)
    } catch (err) {
      toast({
        title: "Download failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/files/${id}`, { method: "DELETE" })
      toast({ title: "File deleted", description: "It can be restored from trash." })
      router.push("/app/files")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const restore = async () => {
    try {
      const restored = await apiFetchRaw<{ data: FileItem }>(`/api/v1/files/${id}/restore`, {
        method: "POST",
      })
      setFile(restored.data)
      toast({ title: "File restored" })
    } catch (err) {
      toast({
        title: "Restore failed",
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

  const attachedLabel = subjectLabel(file)
  const attachedHref = subjectHref(file)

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
              subtitle={file.mimeType ?? "Unknown type"}
              status={{ label: formatBytes(file.sizeBytes), tone: "secondary" }}
            />
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-1 border-t border-border pt-4">
          <QuickAction
            label="Download"
            icon={<path d="M12 4v12M7 11l5 5 5-5M4 20h16" />}
            onClick={() => void download()}
          />
          {canUpdate ? (
            <QuickAction
              label="Restore"
              tone="plain"
              icon={<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />}
              onClick={() => void restore()}
            />
          ) : null}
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
        }
        side={
          <>
            <Card aria-label="File properties">
              <CardHeader title="Properties" />
              <PropertyList
                items={[
                  { label: "Type", value: file.mimeType },
                  {
                    label: "Size",
                    value: <span className="tabular-nums">{formatBytes(file.sizeBytes)}</span>,
                  },
                  {
                    label: "Storage key",
                    value: (
                      <span className="break-all font-mono text-[12px] font-normal text-ink-secondary">
                        {file.storageKey}
                      </span>
                    ),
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
            <Card aria-label="Related records">
              <CardHeader title="Related records" />
              {attachedLabel && attachedHref ? (
                <Link
                  href={attachedHref}
                  className="flex items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                >
                  <span className="min-w-0">
                    <span className="block text-[12px] text-ink-muted">Attached to</span>
                    <span className="block truncate text-sm font-semibold capitalize text-ink-primary">
                      {attachedLabel}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-ink-secondary">
                    →
                  </span>
                </Link>
              ) : (
                <EmptyState
                  className="py-6"
                  title="No related records"
                  description="This file is stored at the workspace level and is not attached to a person, company or deal."
                />
              )}
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${file.fileName}?`}
        description="The file moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
