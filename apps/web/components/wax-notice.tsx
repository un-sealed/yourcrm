"use client"

import { EmptyState, cn } from "@unsealed-crm/ui"
import type { Problem } from "@/lib/api-client"
import { useWax, useWaxUsage } from "@/lib/use-wax"
import { useWorkspaceAccess } from "@/lib/use-me"
import { describeWaxUsage, waxNotice } from "@/lib/wax"
import { ActionLink } from "./page"
import { WaxIcon } from "./wax-icon"

/** Where system admins connect an AI provider. */
const SET_UP_HREF = "/admin/ai"

/** Says that nothing can be asked yet, in the place where the answer would be. */
export function WaxNotSetUp() {
  const notice = waxNotice(useWorkspaceAccess().isSystemAdmin)
  return (
    <div data-testid="wax-not-set-up">
      <EmptyState
        icon={<WaxIcon className="h-6 w-6" />}
        title={notice.title}
        description={notice.text}
        action={
          notice.action ? <ActionLink href={SET_UP_HREF}>{notice.action}</ActionLink> : undefined
        }
      />
    </div>
  )
}

/**
 * The same as a strip above a page that has something to show without Wax.
 * Renders nothing while Wax works. `text` says what still works there.
 */
export function WaxNotice({ text }: { text: string }) {
  const { notSetUp } = useWax()
  const notice = waxNotice(useWorkspaceAccess().isSystemAdmin)
  if (!notSetUp) return null
  return (
    <div
      role="status"
      data-testid="wax-notice"
      className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card bg-surface-1 p-4 shadow-card md:px-5"
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-secondary"
      >
        <WaxIcon className="h-[18px] w-[18px]" />
      </span>
      <div className="min-w-[200px] flex-1">
        <p className="text-sm font-semibold text-ink-primary">{notice.title}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-ink-secondary">{text}</p>
      </div>
      {notice.action ? (
        <ActionLink
          href={SET_UP_HREF}
          variant="outline"
          // White on a white card would read as plain text.
          className="h-10 bg-surface-2 shadow-none hover:bg-surface-2"
        >
          {notice.action}
        </ActionLink>
      ) : null}
    </div>
  )
}

/** A failed request to Wax. The reason is there for system admins only. */
export function WaxProblem({ problem, className }: { problem: Problem; className?: string }) {
  return (
    <div
      role="alert"
      className={cn("rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad", className)}
    >
      <p>{problem.message}</p>
      {problem.reason === null ? null : (
        <p className="mt-1 text-[13px] font-normal [overflow-wrap:anywhere]">
          Shown to system admins only: {problem.reason}
        </p>
      )}
    </div>
  )
}

/** What the workspace has used of its allowance. Only owners and admins see it. */
export function WaxAllowance({ className }: { className?: string }) {
  const usage = useWaxUsage(useWorkspaceAccess().can("admin"))
  if (!usage.data) return null
  const { percent, headline, detail } = describeWaxUsage(usage.data)
  return (
    <section
      aria-label="Allowance"
      data-testid="wax-allowance"
      className={cn("rounded-[16px] bg-surface-2 px-4 py-3", className)}
    >
      <p className="text-[13px] font-semibold text-ink-primary">{headline}</p>
      {percent === null ? null : (
        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
          <div
            className={cn("h-full rounded-full", percent >= 90 ? "bg-bad" : "bg-brand")}
            style={{ width: `${String(percent)}%` }}
          />
        </div>
      )}
      <p className="mt-1.5 text-[12px] leading-relaxed text-ink-muted">{detail}</p>
    </section>
  )
}
