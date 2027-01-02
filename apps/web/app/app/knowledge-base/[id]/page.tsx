"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  ErrorState,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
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
import type { KbArticle, KbCategory } from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

const STATUS_TONE: Record<string, "secondary" | "success" | "outline"> = {
  draft: "secondary",
  published: "success",
  archived: "outline",
}

/**
 * Article detail: header with publish/unpublish/archive/delete actions,
 * read view and an edit form. `body` is Markdown SOURCE TEXT — it is
 * rendered here as plain text inside a `<pre>` in a ~70ch reading column (React escapes text content
 * automatically), never parsed into HTML and never passed through
 * `dangerouslySetInnerHTML`. That is a deliberate P0 scope call (see the
 * module report): no markdown/sanitizer dependency was added.
 */
export default function ArticleDetailPage() {
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [article, setArticle] = useState<KbArticle | null>(null)
  const [categories, setCategories] = useState<KbCategory[]>([])
  const [tab, setTab] = useState("read")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [slugError, setSlugError] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [slug, setSlug] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const [body, setBody] = useState("")
  const [saving, setSaving] = useState(false)
  const [working, setWorking] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<KbArticle>(`/api/v1/knowledge-base/articles/${id}`)
      setArticle(data)
      setTitle(data.title)
      setSlug(data.slug)
      setCategoryId(data.categoryId ?? "")
      setBody(data.body)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.status === 404
            ? "This article does not exist, or you do not have permission to view it as a draft."
            : err.message
          : "Could not load this article.",
      )
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    apiFetch<KbCategory[]>("/api/v1/knowledge-base/categories")
      .then(setCategories)
      .catch(() => undefined)
  }, [])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setSlugError(null)
    try {
      const updated = await apiFetch<KbArticle>(`/api/v1/knowledge-base/articles/${id}`, {
        method: "PATCH",
        body: {
          title: title.trim(),
          slug: slug.trim(),
          body,
          categoryId: categoryId === "" ? null : categoryId,
        },
      })
      setArticle(updated)
      toast({ title: "Article updated" })
    } catch (err) {
      const taken = fieldErrorOf(err, "slug") ?? null
      setSlugError(taken)
      if (taken !== null) return
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const transition = async (action: "publish" | "unpublish" | "archive") => {
    setWorking(true)
    try {
      const updated = await apiFetch<KbArticle>(`/api/v1/knowledge-base/articles/${id}/${action}`, {
        method: "POST",
      })
      setArticle(updated)
      toast({ title: `Article ${action}ed` })
    } catch (err) {
      toast({
        title: `Could not ${action} article`,
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setWorking(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/knowledge-base/articles/${id}`, { method: "DELETE" })
      toast({ title: "Article deleted", description: "It can be restored from trash." })
      router.push("/app/knowledge-base")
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
        aria-label="Loading article"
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

  if (error !== null || article === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/knowledge-base" label="Knowledge base" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This article does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const categoryName = categories.find((c) => c.id === article.categoryId)?.name ?? "Uncategorized"
  const statusTone = STATUS_TONE[article.status] ?? "secondary"

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/knowledge-base" label="Knowledge base" className="mb-4" />

      <RecordHero
        name={article.title}
        actions={
          <>
            {canUpdate ? (
              <QuickAction label="Edit" icon={PAGE_ICONS.edit} onClick={() => setTab("edit")} />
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
          </>
        }
      >
        <RecordHeader
          title={article.title}
          subtitle={`${categoryName} · ${article.viewCount} view${article.viewCount === 1 ? "" : "s"}`}
          status={{ label: article.status, tone: statusTone }}
          actions={
            // Publish / unpublish / archive are all `update` on the service.
            canUpdate ? (
              <>
                {article.status !== "published" ? (
                  <Button size="sm" onClick={() => void transition("publish")} disabled={working}>
                    Publish
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void transition("unpublish")}
                    disabled={working}
                  >
                    Unpublish
                  </Button>
                )}
                {article.status !== "archived" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void transition("archive")}
                    disabled={working}
                  >
                    Archive
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void transition("unpublish")}
                    disabled={working}
                  >
                    Move to draft
                  </Button>
                )}
              </>
            ) : null
          }
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Article sections"
              items={[
                {
                  value: "read",
                  label: "Read",
                  content: (
                    <article className="mx-auto max-w-[70ch] py-4 md:py-6">
                      {article.body.trim() === "" ? (
                        <p className="text-[15px] text-ink-muted">
                          This article has no content yet.
                        </p>
                      ) : (
                        <pre className="whitespace-pre-wrap break-words font-sans text-[16px] leading-[1.75] text-ink-primary">
                          {article.body}
                        </pre>
                      )}
                    </article>
                  ),
                },
                {
                  value: "edit",
                  label: "Edit",
                  content: (
                    <form onSubmit={save} className="flex flex-col gap-4 pt-1">
                      <Field label="Title" htmlFor="kb-edit-title">
                        <TextField
                          id="kb-edit-title"
                          value={title}
                          onChange={(e) => setTitle(e.currentTarget.value)}
                        />
                      </Field>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                          label="Slug"
                          htmlFor="kb-edit-slug"
                          error={slugError}
                          hint="Lowercase letters, numbers and single - or _ separators. Must be unique in this workspace."
                        >
                          <TextField
                            id="kb-edit-slug"
                            value={slug}
                            onChange={(e) => setSlug(e.currentTarget.value)}
                          />
                        </Field>
                        <Field label="Category" htmlFor="kb-edit-category">
                          <Select
                            id="kb-edit-category"
                            value={categoryId}
                            onChange={(e) => setCategoryId(e.currentTarget.value)}
                            options={[
                              { value: "", label: "Uncategorized" },
                              ...categories.map((c) => ({ value: c.id, label: c.name })),
                            ]}
                          />
                        </Field>
                      </div>
                      <Field
                        label="Body (Markdown)"
                        htmlFor="kb-edit-body"
                        hint="Stored as plain Markdown source and displayed as plain text — no HTML is rendered."
                      >
                        <TextArea
                          id="kb-edit-body"
                          value={body}
                          onChange={(e) => setBody(e.currentTarget.value)}
                          rows={14}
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
                            timestamp: new Date(article.createdAt).toLocaleString(),
                            dateTime: article.createdAt,
                            body: "Article created.",
                          },
                          ...(article.publishedAt
                            ? [
                                {
                                  id: "published",
                                  actor: "System",
                                  timestamp: new Date(article.publishedAt).toLocaleString(),
                                  dateTime: article.publishedAt,
                                  body: "Article published.",
                                },
                              ]
                            : []),
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(article.updatedAt).toLocaleString(),
                            dateTime: article.updatedAt,
                            body: "Article last updated.",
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
          <Card aria-labelledby="kb-about-title">
            <CardHeader id="kb-about-title" title="About" />
            <PropertyList
              items={[
                { label: "Status", value: <Badge tone={statusTone}>{article.status}</Badge> },
                { label: "Category", value: categoryName },
                {
                  label: "Views",
                  value: <span className="tabular-nums">{article.viewCount.toLocaleString()}</span>,
                },
                { label: "Slug", value: <span className="break-all">{article.slug}</span> },
                {
                  label: "Published",
                  value: article.publishedAt
                    ? new Date(article.publishedAt).toLocaleDateString()
                    : null,
                },
                { label: "Created", value: new Date(article.createdAt).toLocaleDateString() },
                { label: "Last updated", value: new Date(article.updatedAt).toLocaleDateString() },
              ]}
            />
          </Card>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${article.title}"?`}
        description="The article moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
