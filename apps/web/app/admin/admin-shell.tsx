"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ErrorState, Skeleton, cn } from "@unsealed-crm/ui"
import { Card } from "@/components/page"
import { BrandMark } from "@/components/brand-mark"
import { useCurrentUser } from "@/lib/use-me"

/**
 * System admin console — the software's own settings, for SYSTEM ADMINS
 * (users.system_role = 'system_admin'), not workspace owners/admins.
 *
 * Deliberately a separate area from /app: it configures the installation
 * every workspace runs on. It holds the AI provider today; the full admin
 * website (workspaces, usage, billing…) grows here later.
 *
 * This gate is for the UI only — every /api/v1/system route re-checks the
 * role on the server.
 */

const NAV = [{ href: "/admin/ai", label: "AI provider" }] as const

export function AdminShell({ children }: { children: React.ReactNode }) {
  const me = useCurrentUser()
  const pathname = usePathname()

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col gap-6 p-3 md:p-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-pill bg-night py-2 pl-3 pr-2 text-night-ink shadow-card">
        <span className="flex items-center gap-2.5">
          <BrandMark className="h-8 w-8 text-night-ink" />
          <span className="text-[15px] font-semibold">Unsealed CRM</span>
          <span className="rounded-pill bg-volt px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-volt-ink">
            System admin
          </span>
        </span>
        <nav aria-label="System admin" className="flex items-center gap-1">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={pathname.startsWith(item.href) ? "page" : undefined}
              className={cn(
                "flex h-9 items-center rounded-pill px-4 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt",
                pathname.startsWith(item.href)
                  ? "bg-white/[0.12] text-night-ink"
                  : "text-night-ink-muted hover:bg-white/[0.06] hover:text-night-ink",
              )}
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/app/dashboard"
            className="ml-1 flex h-9 items-center gap-1.5 rounded-pill bg-white/[0.06] px-4 text-[13px] font-semibold text-night-ink transition-colors hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Back to app
          </Link>
        </nav>
      </header>

      <main className="flex flex-col gap-4">
        {me.isPending ? (
          <div className="flex flex-col gap-3" aria-busy="true" aria-label="Checking access">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-[320px] w-full rounded-card" />
          </div>
        ) : me.isError ? (
          <Card>
            <ErrorState
              message="We couldn't check your access."
              onRetry={() => void me.refetch()}
            />
          </Card>
        ) : me.data === null ? (
          <Gate
            title="Sign in first"
            message="The system admin console needs a signed-in system admin."
            href="/login"
            action="Log in"
          />
        ) : !me.data?.isSystemAdmin ? (
          <Gate
            title="System admins only"
            message="This area configures the software for every workspace. Workspace owners and admins don't have access — ask whoever runs this installation."
            href="/app/dashboard"
            action="Back to app"
          />
        ) : (
          children
        )}
      </main>
    </div>
  )
}

function Gate({
  title,
  message,
  href,
  action,
}: {
  title: string
  message: string
  href: string
  action: string
}) {
  return (
    <section className="mx-auto mt-10 flex w-full max-w-md flex-col items-center rounded-card bg-surface-1 px-6 py-10 text-center shadow-card">
      <span
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-ink-secondary"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5"
        >
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </span>
      <h1 className="mt-4 text-[20px] font-semibold text-ink-primary">{title}</h1>
      <p className="mt-1.5 text-sm text-ink-secondary">{message}</p>
      <Link
        href={href}
        className="mt-6 flex h-10 items-center rounded-pill bg-brand px-5 text-sm font-semibold text-surface-1 transition-colors hover:bg-brand-hover"
      >
        {action}
      </Link>
    </section>
  )
}
