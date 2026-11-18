"use client"

import Link from "next/link"
import { EmptyState, ErrorState, Skeleton, cn } from "@unsealed-crm/ui"
import { Card, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import { fetchPortalIdentity, type PortalIdentity } from "./portal-client"
import { usePortalResource } from "./use-portal-resource"

/**
 * Portal overview.
 *
 * Shows only what the signed-in identity is entitled to: the API returns the
 * entitlements resolved from its live access grants, and a section the
 * customer has no grant for is not linked at all. That is presentation, not
 * protection — the API answers 404 for anything out of scope regardless of
 * what this page renders.
 */

const SECTIONS = [
  {
    key: "tickets",
    href: "/portal/tickets",
    title: "Support tickets",
    description: "Track the requests you have raised and read our replies.",
  },
  {
    key: "invoices",
    href: "/portal/invoices",
    title: "Invoices",
    description: "See what has been billed, what is paid and what is outstanding.",
  },
  {
    key: "quotes",
    href: "/portal/quotes",
    title: "Quotes",
    description: "Review the quotes we have sent you.",
  },
] as const

export default function PortalOverviewPage() {
  const { data, error, loading, reload } = usePortalResource<PortalIdentity>(
    (signal) => fetchPortalIdentity(signal),
    [],
  )

  if (loading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading your portal">
        <div className="flex flex-col gap-2 pb-5 pt-1">
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-4 w-56" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[168px] rounded-card" />
          ))}
        </div>
      </div>
    )
  }

  if (error)
    return (
      <Card>
        <ErrorState message={error} onRetry={reload} />
      </Card>
    )
  if (!data)
    return (
      <Card>
        <EmptyState title="Nothing to show yet." />
      </Card>
    )

  const available = SECTIONS.filter((section) => data.entitlements[section.key])

  return (
    <div>
      <PageHeader
        title={`Welcome${data.displayName ? `, ${data.displayName}` : ""}`}
        description={`Signed in as ${data.email}`}
      />

      {available.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing has been shared with you yet"
            description="When we share a ticket, quote or invoice with you it will appear here."
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {available.map((section, i) => {
            const volt = i === 0
            return (
              <Link
                key={section.key}
                href={section.href}
                className={cn(
                  "group flex min-h-[168px] flex-col justify-between gap-6 rounded-card p-5 shadow-card transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page",
                  volt ? "bg-volt text-volt-ink" : "bg-surface-1 text-ink-primary",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-10 w-10 items-center justify-center self-end rounded-full transition-colors",
                    volt
                      ? "bg-volt-hover"
                      : "bg-surface-2 group-hover:bg-brand group-hover:text-surface-1",
                  )}
                >
                  <Icon className="h-4 w-4">{PAGE_ICONS.arrowUpRight}</Icon>
                </span>
                <span>
                  <span className="block text-[17px] font-semibold">{section.title}</span>
                  <span
                    className={cn(
                      "mt-1 block text-[13px] leading-relaxed",
                      volt ? "text-volt-ink opacity-80" : "text-ink-secondary",
                    )}
                  >
                    {section.description}
                  </span>
                </span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
