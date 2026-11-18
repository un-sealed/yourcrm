"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button, CloseGlyph, EmptyState, ErrorState, Select, cn } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { Card, Icon, Monogram, PAGE_ICONS, PageHeader } from "@/components/page"
import { ResultsSkeleton } from "./_components/results-skeleton"
import {
  flattenGroups,
  groupHits,
  hitOptionId,
  hrefForHit,
  nextActiveIndex,
  objectLabel,
  SEARCH_OBJECT_TYPES,
  type SearchHit,
  type SearchResponse,
} from "./types"

const LIMIT = 20
const LISTBOX_ID = "search-results"

const OBJECT_OPTIONS = [
  { value: "", label: "All records" },
  ...SEARCH_OBJECT_TYPES.map((objectType) => ({
    value: objectType,
    label: objectLabel(objectType),
  })),
]

/**
 * Global search (spec 28-search, P0).
 *
 * Keyboard-first: the input owns focus, ArrowUp/ArrowDown walk the flattened
 * result list across groups, Enter opens the highlighted record and Escape
 * clears the query. The list is a combobox/listbox pair so screen readers
 * announce the active row through `aria-activedescendant`.
 *
 * Results arrive already filtered by the caller's permissions — the API does
 * that server-side (`packages/crm/src/search/policy.ts`). Nothing is hidden
 * here for security reasons; UI hiding is not a boundary.
 */
export default function SearchPage() {
  const router = useRouter()
  const [input, setInput] = useState("")
  const [query, setQuery] = useState("")
  const [object, setObject] = useState("")
  const [hits, setHits] = useState<SearchHit[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  // Debounce typing into the committed query so every keystroke is not a request.
  useEffect(() => {
    const trimmed = input.trim()
    const timer = setTimeout(() => setQuery(trimmed), 200)
    return () => clearTimeout(timer)
  }, [input])

  const buildPath = useCallback(
    (cursor?: string) => {
      const params = new URLSearchParams({ query, limit: String(LIMIT) })
      if (object !== "") params.set("object", object)
      if (cursor !== undefined) params.set("cursor", cursor)
      return `/api/v1/search?${params.toString()}`
    },
    [query, object],
  )

  const load = useCallback(async () => {
    if (query === "") {
      setHits([])
      setNextCursor(null)
      setHasSearched(false)
      setError(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<SearchResponse>(buildPath())
      setHits(res.data)
      setNextCursor(res.pagination.nextCursor)
      setActiveIndex(res.data.length > 0 ? 0 : -1)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not run that search.")
      setHits([])
      setNextCursor(null)
    } finally {
      setHasSearched(true)
      setLoading(false)
    }
  }, [buildPath, query])

  useEffect(() => {
    void load()
  }, [load])

  const loadMore = async () => {
    if (nextCursor === null) return
    setLoadingMore(true)
    try {
      const res = await apiFetchRaw<SearchResponse>(buildPath(nextCursor))
      setHits((prev) => [...prev, ...res.data])
      setNextCursor(res.pagination.nextCursor)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load more results.")
    } finally {
      setLoadingMore(false)
    }
  }

  const groups = useMemo(() => groupHits(hits), [hits])
  const ordered = useMemo(() => flattenGroups(groups), [groups])
  const active = activeIndex >= 0 ? ordered[activeIndex] : undefined

  const open = (hit: SearchHit | undefined) => {
    if (!hit) return
    const href = hrefForHit(hit)
    if (href !== null) router.push(href)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex((current) =>
        nextActiveIndex(current, event.key === "ArrowDown" ? 1 : -1, ordered.length),
      )
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      open(active)
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      setInput("")
      setActiveIndex(-1)
    }
  }

  // Keep the highlighted row in view while the keyboard walks the list.
  useEffect(() => {
    if (!active) return
    const element = document.getElementById(hitOptionId(active))
    element?.scrollIntoView({ block: "nearest" })
  }, [active])

  const showSkeleton = loading && hits.length === 0
  const showEmpty = !loading && error === null && hasSearched && hits.length === 0

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4">
      <PageHeader
        className="pb-1"
        eyebrow="Workspace"
        title="Search"
        description="Only records you have permission to see are returned."
      />

      <Card className="p-3 md:p-3">
        <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
          <label className="flex h-14 min-w-0 flex-1 items-center gap-3 rounded-pill bg-surface-2 px-5 text-ink-primary transition-shadow focus-within:ring-4 focus-within:ring-brand/10">
            <Icon className="h-5 w-5 shrink-0 text-ink-muted">{PAGE_ICONS.search}</Icon>
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.currentTarget.value)}
              onKeyDown={onKeyDown}
              placeholder="Search people, companies, deals…"
              aria-label="Search all records"
              autoFocus
              role="combobox"
              aria-expanded={ordered.length > 0}
              aria-controls={LISTBOX_ID}
              aria-autocomplete="list"
              {...(active === undefined ? {} : { "aria-activedescendant": hitOptionId(active) })}
              className="h-full min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-ink-muted"
            />
            {input !== "" ? (
              <button
                type="button"
                onClick={() => {
                  setInput("")
                  setActiveIndex(-1)
                  inputRef.current?.focus()
                }}
                aria-label="Clear search"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-1 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
              >
                <CloseGlyph />
              </button>
            ) : null}
          </label>
          <Select
            value={object}
            onChange={(e) => setObject(e.currentTarget.value)}
            options={OBJECT_OPTIONS}
            aria-label="Limit results to one record type"
            className="h-14 rounded-pill border-transparent bg-surface-2 pl-5 pr-10 md:w-60"
          />
        </div>
        <p className="mt-2.5 flex flex-wrap items-center gap-1.5 px-2 text-[12px] text-ink-muted">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> to move, <Kbd>Enter</Kbd> to open, <Kbd>Esc</Kbd> to clear.
        </p>
      </Card>

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {loading ? "Searching…" : `${hits.length} results`}
      </div>

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : showSkeleton ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Searching">
          <ResultsSkeleton />
        </div>
      ) : showEmpty ? (
        <Card>
          <EmptyState
            icon={<Icon className="h-6 w-6">{PAGE_ICONS.search}</Icon>}
            title={`No results for “${query}”`}
            description="Try fewer words, a different spelling, or widen the record type filter."
          />
        </Card>
      ) : !hasSearched ? (
        <Card>
          <EmptyState
            icon={<Icon className="h-6 w-6">{PAGE_ICONS.search}</Icon>}
            title="Search everything"
            description="Start typing to find people, companies, deals, tasks and more across this workspace."
          />
        </Card>
      ) : (
        <ul
          id={LISTBOX_ID}
          role="listbox"
          aria-label="Search results"
          className="flex flex-col gap-4"
        >
          {groups.map((group) => (
            <li key={group.objectType} role="presentation">
              <Card as="div">
                <div className="mb-3 flex items-center gap-2.5">
                  <h2 className="text-[17px] font-semibold text-ink-primary">{group.label}</h2>
                  <span className="rounded-pill bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-ink-secondary">
                    {group.hits.length}
                  </span>
                </div>
                <ul role="group" aria-label={group.label} className="flex flex-col gap-1">
                  {group.hits.map((hit) => {
                    const index = ordered.indexOf(hit)
                    const selected = index === activeIndex
                    const href = hrefForHit(hit)
                    const content = (
                      <>
                        <Monogram name={hit.title} size="md" />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate font-semibold text-ink-primary">
                            {hit.title}
                          </span>
                          {hit.subtitle !== null && hit.subtitle !== "" ? (
                            <span className="truncate text-[13px] text-ink-secondary">
                              {hit.subtitle}
                            </span>
                          ) : null}
                          {hit.snippet !== null && hit.snippet !== "" ? (
                            <span className="line-clamp-2 text-[13px] text-ink-muted">
                              {hit.snippet}
                            </span>
                          ) : null}
                        </span>
                        {href !== null ? (
                          <span
                            aria-hidden="true"
                            className={cn(
                              "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors",
                              selected
                                ? "bg-volt text-volt-ink"
                                : "bg-surface-2 text-ink-muted group-hover:text-ink-primary",
                            )}
                          >
                            <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
                          </span>
                        ) : null}
                      </>
                    )
                    const className = cn(
                      "group flex items-center gap-3 rounded-[16px] px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                      selected ? "bg-surface-2 ring-1 ring-border-strong" : "hover:bg-surface-2",
                    )
                    return (
                      <li
                        key={hit.id}
                        id={hitOptionId(hit)}
                        role="option"
                        aria-selected={selected}
                        onMouseEnter={() => setActiveIndex(index)}
                      >
                        {href === null ? (
                          <div className={className}>{content}</div>
                        ) : (
                          <Link href={href} className={className}>
                            {content}
                          </Link>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {nextCursor !== null && error === null ? (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          {loadingMore ? "Loading…" : "Load more"}
        </Button>
      ) : null}
    </div>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[6px] bg-surface-2 px-1.5 font-sans text-[11px] font-semibold text-ink-secondary">
      {children}
    </kbd>
  )
}
