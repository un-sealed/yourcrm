"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
import type { KbArticle, KbCategory } from "../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** Create-article form: required fields first, body last. Slug is derived
 * from the title but stays editable — it is validated server-side against a
 * strict allowlist and must be unique in the workspace. */
function NewArticleForm() {
  const router = useRouter()
  const [title, setTitle] = useState("")
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
  const [categoryId, setCategoryId] = useState("")
  const [categories, setCategories] = useState<KbCategory[]>([])
  const [body, setBody] = useState("")
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [slugError, setSlugError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    apiFetch<KbCategory[]>("/api/v1/knowledge-base/categories")
      .then(setCategories)
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!slugTouched) setSlug(slugify(title))
  }, [title, slugTouched])

  const dirty = title !== "" || body !== ""
  useUnsavedGuard(dirty && !saving)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (title.trim() === "") {
      setFieldError("Title is required.")
      return
    }
    if (slug.trim() === "") {
      setFieldError("Slug is required.")
      return
    }
    setFieldError(null)
    setSlugError(null)
    setSaving(true)
    try {
      const article = await apiFetch<KbArticle>("/api/v1/knowledge-base/articles", {
        method: "POST",
        body: {
          title: title.trim(),
          slug: slug.trim(),
          body,
          ...(categoryId === "" ? {} : { categoryId }),
        },
      })
      toast({ title: "Article created", description: "Saved as a draft." })
      router.push(`/app/knowledge-base/${article.id}`)
    } catch (err) {
      const taken = fieldErrorOf(err, "slug") ?? null
      setSlugError(taken)
      if (taken !== null) return
      setFieldError(err instanceof ApiError ? err.message : "Could not create the article.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/knowledge-base", label: "Knowledge base" }}
        title="New article"
        description="Write a help article. It is saved as a draft until you publish it."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection
            title="Article"
            description="The title readers see and the address it lives at."
          >
            <Field label="Title" htmlFor="kb-title" required error={fieldError}>
              <TextField
                id="kb-title"
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
                placeholder="How to reset your password"
                required
                invalid={fieldError !== null && title.trim() === ""}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Slug"
                htmlFor="kb-slug"
                required
                error={slugError}
                hint="Lowercase letters, numbers and single - or _ separators. Must be unique in this workspace."
              >
                <TextField
                  id="kb-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.currentTarget.value)
                    setSlugTouched(true)
                  }}
                  placeholder="how-to-reset-your-password"
                  required
                />
              </Field>
              <Field label="Category" htmlFor="kb-category">
                <Select
                  id="kb-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.currentTarget.value)}
                  options={[
                    { value: "", label: "Uncategorized" },
                    ...categories.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
              </Field>
            </div>
          </FormSection>
          <FormSection title="Content" description="Written in Markdown. Optional for a draft.">
            <Field
              label="Body (Markdown)"
              htmlFor="kb-body"
              hint="Stored as plain Markdown source and displayed as plain text — no HTML is rendered."
            >
              <TextArea
                id="kb-body"
                value={body}
                onChange={(e) => setBody(e.currentTarget.value)}
                placeholder="## Overview&#10;&#10;Write the article here…"
                rows={14}
              />
            </Field>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/knowledge-base")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create article"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewArticlePage() {
  return (
    <RequireWorkspaceAccess action="create" title="New article" eyebrow="Service">
      <NewArticleForm />
    </RequireWorkspaceAccess>
  )
}
