"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  FilterBuilder,
  Select,
  Skeleton,
  TextField,
  decodeFilterTree,
  emptyFilterTree,
  encodeFilterTree,
  toast,
  type DataTableColumn,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { countConditions } from "@/lib/filter-count"
import {
  ActionLink,
  Card,
  CardHeader,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import { treeToKbArticleParams } from "./filters"
import {
  KB_ARTICLE_FILTER_FIELDS,
  type KbArticle,
  type KbArticleListResponse,
  type KbCategory,
} from "./types"
import { useWorkspaceAccess } from "@/lib/use-me"

const STATUS_TONE: Record<string, "secondary" | "success" | "outline"> = {
  draft: "secondary",
  published: "success",
  archived: "outline",
}

function articleColumns(categories: KbCategory[]): DataTableColumn<KbArticle>[] {
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? null
  return [
    {
      id: "title",
      header: "Title",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/knowledge-base/${row.id}`}
          className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
        >
          <Monogram name={row.title} size="sm" />
          <span className="group-hover:underline">{row.title}</span>
        </Link>
      ),
    },
    {
      id: "category",
      header: "Category",
      accessor: (row) => {
        const name = categoryName(row.categoryId)
        return name !== null ? (
          <span className="text-ink-secondary">{name}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        )
      },
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => <Badge tone={STATUS_TONE[row.status] ?? "secondary"}>{row.status}</Badge>,
    },
    {
      id: "views",
      header: "Views",
      accessor: (row) => (
        <span className="tabular-nums text-ink-secondary">{row.viewCount.toLocaleString()}</span>
      ),
    },
  ]
}

export default function KnowledgeBaseListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const [rows, setRows] = useState<KbArticle[]>([])
  const [categories, setCategories] = useState<KbCategory[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const [tree, setTree] = useState<FilterTree>(() => emptyFilterTree())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [newCategoryName, setNewCategoryName] = useState("")
  const [creatingCategory, setCreatingCategory] = useState(false)

  const params = useMemo(() => {
    const fromTree = treeToKbArticleParams(tree)
    const query = search.trim() !== "" ? search.trim() : fromTree.query
    return { query, status: fromTree.status }
  }, [search, tree])

  const loadCategories = useCallback(async () => {
    try {
      const data = await apiFetch<KbCategory[]>("/api/v1/knowledge-base/categories")
      setCategories(data)
    } catch {
      // Category filter is best-effort: the article list still works without it.
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (params.query) qs.set("query", params.query)
      if (params.status) qs.set("status", params.status)
      if (categoryId) qs.set("categoryId", categoryId)
      const res = await apiFetchRaw<KbArticleListResponse>(
        `/api/v1/knowledge-base/articles?${qs.toString()}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load articles.")
    } finally {
      setLoading(false)
    }
  }, [cursor, params.query, params.status, categoryId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadCategories()
  }, [loadCategories])

  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      const encoded = url.searchParams.get("filter")
      if (encoded) setTree(decodeFilterTree(encoded))
      const q = url.searchParams.get("q")
      if (q) setSearch(q)
    } catch {
      // Shareable URLs are best-effort; the list works without them.
    }
  }, [])

  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      url.searchParams.set("filter", encodeFilterTree(tree))
      if (search.trim() !== "") url.searchParams.set("q", search.trim())
      else url.searchParams.delete("q")
      window.history.replaceState(null, "", url.toString())
    } catch {
      // Non-browser render: skip URL persistence.
    }
  }, [tree, search])

  const columns = useMemo(() => articleColumns(categories), [categories])

  const createCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newCategoryName.trim() === "") return
    setCreatingCategory(true)
    try {
      const slug = newCategoryName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
      await apiFetch<KbCategory>("/api/v1/knowledge-base/categories", {
        method: "POST",
        body: { name: newCategoryName.trim(), slug },
      })
      setNewCategoryName("")
      await loadCategories()
      toast({ title: "Category created" })
    } catch (err) {
      toast({
        title: "Could not create category",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setCreatingCategory(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Service"
        title="Knowledge Base"
        description="Help articles your customers and team can find answers in."
        actions={
          canCreate ? (
            <ActionLink href="/app/knowledge-base/new" icon={PAGE_ICONS.plus}>
              New article
            </ActionLink>
          ) : null
        }
      />

      <ListToolbar
        activeFilters={countConditions(tree)}
        search={
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCursor(null)
            }}
            placeholder="Search articles…"
            label="Search articles"
          />
        }
        extra={
          <div className="flex items-center">
            <label htmlFor="kb-category-filter" className="sr-only">
              Category
            </label>
            <Select
              id="kb-category-filter"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.currentTarget.value)
                setCursor(null)
              }}
              options={[
                { value: "", label: "All categories" },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
              className="h-11 w-48 rounded-pill border-transparent bg-surface-2 pl-4"
            />
          </div>
        }
        filters={
          <FilterBuilder
            value={tree}
            onChange={(next) => {
              setTree(next)
              setCursor(null)
            }}
            fields={KB_ARTICLE_FILTER_FIELDS}
          />
        }
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {error !== null ? (
            <Card>
              <ErrorState message={error} onRetry={() => void load()} />
            </Card>
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              getRowId={(row) => row.id}
              loading={loading}
              pagination={{ cursor, ...pagination }}
              onPageChange={(next) => setCursor(next)}
              empty={
                <EmptyState
                  title="No articles yet"
                  description="Write your first article to start building the knowledge base."
                  action={
                    canCreate ? (
                      <ActionLink href="/app/knowledge-base/new" icon={PAGE_ICONS.plus}>
                        New article
                      </ActionLink>
                    ) : null
                  }
                />
              }
            />
          )}
          {loading && rows.length === 0 && !error ? (
            <div className="mt-4 flex flex-col gap-2" aria-hidden="true">
              <Skeleton className="h-[60px] w-full rounded-[16px]" />
              <Skeleton className="h-[60px] w-full rounded-[16px]" />
            </div>
          ) : null}
        </div>

        <Card aria-labelledby="kb-categories-title">
          <CardHeader
            id="kb-categories-title"
            title="Categories"
            subtitle="Group articles so readers can browse by topic."
          />
          {categories.length === 0 ? (
            <p className="mb-4 text-sm text-ink-muted">No categories yet.</p>
          ) : (
            <ul className="mb-4 flex flex-wrap gap-2">
              {categories.map((c) => (
                <li
                  key={c.id}
                  className="rounded-pill bg-surface-2 px-3 py-1.5 text-[13px] font-semibold text-ink-secondary"
                >
                  {c.name}
                </li>
              ))}
            </ul>
          )}
          {canCreate ? (
            <form onSubmit={createCategory} className="flex items-end gap-2">
              <Field label="New category" htmlFor="kb-new-category" className="min-w-0 flex-1">
                <TextField
                  id="kb-new-category"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.currentTarget.value)}
                  placeholder="Guides"
                />
              </Field>
              <Button type="submit" variant="outline" disabled={creatingCategory}>
                Add
              </Button>
            </form>
          ) : null}
        </Card>
      </div>
    </div>
  )
}
