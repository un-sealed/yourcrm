import { create } from "zustand"

/**
 * Recently opened records, for the sidebar's "Recent" section.
 *
 * Per-browser convenience state, so it lives in localStorage (never the
 * source of truth for anything). Every storage access is guarded: a private
 * window or blocked storage just means an empty list.
 */

export type RecentKind = "person" | "company" | "deal" | "lead"

export type RecentRecord = {
  kind: RecentKind
  id: string
  name: string
  href: string
  visitedAt: number
}

export const RECENTS_LIMIT = 5
const STORAGE_KEY = "unsealed-crm.recents.v1"

const SEGMENT_KIND: Record<string, { kind: RecentKind; api: string }> = {
  people: { kind: "person", api: "/api/v1/people" },
  companies: { kind: "company", api: "/api/v1/companies" },
  deals: { kind: "deal", api: "/api/v1/deals" },
  leads: { kind: "lead", api: "/api/v1/leads" },
}

/**
 * Which record a pathname is the detail page of, if any.
 * `/app/people/<id>` -> person; `/app/people/new` and sub-pages -> null.
 */
export function recordFromPath(
  pathname: string,
): { kind: RecentKind; id: string; href: string; apiPath: string } | null {
  const match = /^\/app\/([a-z-]+)\/([^/]+)\/?$/.exec(pathname)
  if (!match) return null
  const [, segment = "", id = ""] = match
  const entry = SEGMENT_KIND[segment]
  if (!entry || id === "new" || id.length < 8) return null
  return { kind: entry.kind, id, href: `/app/${segment}/${id}`, apiPath: `${entry.api}/${id}` }
}

/** Display name from a record payload: `name`, else first + last name. */
export function displayNameOf(record: Record<string, unknown>): string | null {
  if (typeof record.name === "string" && record.name.trim()) return record.name.trim()
  const first = typeof record.firstName === "string" ? record.firstName.trim() : ""
  const last = typeof record.lastName === "string" ? record.lastName.trim() : ""
  const full = `${first} ${last}`.trim()
  return full || null
}

/** Move (or insert) a record to the front, de-duplicated, capped at `RECENTS_LIMIT`. */
export function pushRecent(list: RecentRecord[], entry: RecentRecord): RecentRecord[] {
  return [entry, ...list.filter((r) => !(r.kind === entry.kind && r.id === entry.id))].slice(
    0,
    RECENTS_LIMIT,
  )
}

function read(): RecentRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as RecentRecord[]).slice(0, RECENTS_LIMIT) : []
  } catch {
    return []
  }
}

function write(list: RecentRecord[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable: the list just won't survive a reload.
  }
}

type RecentsState = {
  items: RecentRecord[]
  hydrated: boolean
  hydrate: () => void
  add: (entry: RecentRecord) => void
  remove: (kind: RecentKind, id: string) => void
  clear: () => void
}

export const useRecents = create<RecentsState>()((set, get) => ({
  items: [],
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return
    set({ items: read(), hydrated: true })
  },
  add: (entry) => {
    const items = pushRecent(get().items, entry)
    write(items)
    set({ items })
  },
  remove: (kind, id) => {
    const items = get().items.filter((r) => !(r.kind === kind && r.id === id))
    write(items)
    set({ items })
  },
  clear: () => {
    write([])
    set({ items: [] })
  },
}))
