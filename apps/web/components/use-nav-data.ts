"use client"

import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiFetchRaw } from "@/lib/api-client"
import { displayNameOf, recordFromPath, useRecents } from "@/lib/recents"
import { useCurrentUser } from "@/lib/use-me"

type ListEnvelope = { data: unknown[]; pagination?: { nextCursor: string | null } }

const COUNT_PAGE = 100
const COUNT_REFRESH_MS = 60_000

/** Size of a filtered list, read from one page (past a page we only know "100+"). */
async function countOf(path: string, signal?: AbortSignal): Promise<number> {
  const res = await apiFetchRaw<ListEnvelope>(path, { signal })
  const n = res.data.length
  return res.pagination?.nextCursor ? Math.max(n, COUNT_PAGE) : n
}

function endOfToday(): string {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d.toISOString()
}

/**
 * Live sidebar badges: unread inbox items, and my open tasks due today or
 * overdue. There is no count endpoint, so each reads one filtered page; a
 * failed request yields no badge rather than a wrong number.
 */
export function useNavCounts(): Record<string, number | undefined> {
  const inbox = useQuery({
    queryKey: ["nav-count", "inbox"],
    queryFn: ({ signal }) => countOf(`/api/v1/inbox?unread=true&limit=${COUNT_PAGE}`, signal),
    refetchInterval: COUNT_REFRESH_MS,
    retry: false,
  })
  const tasks = useQuery({
    queryKey: ["nav-count", "tasks"],
    queryFn: ({ signal }) =>
      countOf(
        `/api/v1/tasks?status=open&mine=true&dueBefore=${encodeURIComponent(endOfToday())}&limit=${COUNT_PAGE}`,
        signal,
      ),
    refetchInterval: COUNT_REFRESH_MS,
    retry: false,
  })
  return { "/app/inbox": inbox.data, "/app/tasks": tasks.data }
}

/** Workspace display name for the switcher; falls back to the product name. */
export function useWorkspaceProfile() {
  return useQuery({
    queryKey: ["workspace-profile"],
    queryFn: async ({ signal }) => {
      const res = await apiFetchRaw<{ data: { name: string; slug: string } }>(
        "/api/v1/settings/workspace",
        { signal },
      )
      return res.data
    },
    staleTime: 10 * 60_000,
    retry: false,
  })
}

/**
 * Record detail pages feed the "Recent" list. The name comes from the
 * record's own endpoint (pages don't publish it), and a record that no
 * longer resolves is dropped instead of lingering as a dead link.
 */
export function useTrackRecents(pathname: string) {
  const add = useRecents((s) => s.add)
  const remove = useRecents((s) => s.remove)
  const hydrate = useRecents((s) => s.hydrate)
  const me = useCurrentUser().data
  const userId = me?.id
  const workspaceId = me?.workspaceId

  useEffect(() => {
    if (userId && workspaceId) hydrate({ userId, workspaceId })
  }, [hydrate, userId, workspaceId])

  useEffect(() => {
    const target = recordFromPath(pathname)
    if (!target) return
    const controller = new AbortController()
    apiFetchRaw<{ data: Record<string, unknown> }>(target.apiPath, { signal: controller.signal })
      .then((res) => {
        const name = displayNameOf(res.data)
        if (name) {
          add({ kind: target.kind, id: target.id, href: target.href, name, visitedAt: Date.now() })
        }
      })
      .catch((err: unknown) => {
        if ((err as { status?: number }).status === 404) remove(target.kind, target.id)
      })
    return () => controller.abort()
  }, [pathname, add, remove])
}
