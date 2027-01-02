"use client"

import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { Skeleton, cn } from "@unsealed-crm/ui"
import { getOverview } from "@/lib/api-client"
import { firstName, greetingFor, useCurrentUser } from "@/lib/use-me"
import { OnboardingChecklist } from "@/components/onboarding-checklist"
import { WaxGlyph } from "@/components/wax-icon"
import { useWax } from "@/lib/use-wax"
import { WAX } from "@/lib/wax"
import { Card, CardHeader, ICONS, Icon, KpiTile, PipelineHero } from "./_components/cards"
import { TrendChart, WeekChart } from "./_components/charts"
import { deltaChip, formatCount, formatMoney, peakIndex } from "./_components/format"
import { RecentDealsTable } from "./_components/recent-deals"

/**
 * Workspace home — "Ink & Volt" (docs/design/DASHBOARD-REDESIGN.md §3).
 *
 *   greeting + quick actions
 *   night pipeline hero │ 2×2 KPI tiles (one volt)
 *   created-vs-won bars │ this week's activity
 *   recent deals table  │ workspace setup
 *
 * Every number comes from ONE request, `GET /api/v1/overview`, so no two
 * panels can disagree. Where the API cannot source a figure it sends
 * `null`, and the page renders the absence (no delta chip), never a zero.
 */

const QUICK_ACTIONS = [
  { href: "/app/people/new", label: "New person", icon: ICONS.person },
  { href: "/app/activities/new", label: "Log activity", icon: ICONS.note },
  { href: "/app/calendar/new", label: "Schedule", icon: ICONS.calendar },
  { href: "/app/ai", label: WAX.ask, icon: <WaxGlyph /> },
]

/** Greeting + date, resolved after mount so server and client never disagree on the clock. */
function useGreeting() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => setNow(new Date()), [])
  if (!now) return { greeting: "Welcome back", date: " " }
  return {
    greeting: greetingFor(now.getHours()),
    date: now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }),
  }
}

function Header() {
  const me = useCurrentUser()
  const { greeting, date } = useGreeting()
  const { notSetUp } = useWax()
  const name = me.data ? firstName(me.data.name) : null
  // Without a provider nobody can ask anything, so it is not offered.
  const actions = QUICK_ACTIONS.filter((action) => !notSetUp || action.href !== "/app/ai")

  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5 pb-6 pt-2">
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink-muted">{date}</p>
        <h1 className="mt-1.5 text-[34px] font-light leading-[1.1] tracking-[-0.035em] text-ink-primary md:text-[44px]">
          {greeting}
          {name ? (
            <>
              , <span className="font-semibold">{name}</span>
            </>
          ) : null}
        </h1>
        <p className="mt-2 text-[15px] text-ink-secondary">
          Here&apos;s how your pipeline moved over the last 30 days.
        </p>
      </div>
      <nav aria-label="Quick actions" className="flex flex-wrap gap-2">
        {actions.map((action) => (
          <Link
            key={action.href}
            href={action.href}
            className="group inline-flex h-11 items-center gap-2.5 rounded-pill bg-surface-1 py-1 pl-1 pr-4 text-[13px] font-semibold text-ink-primary shadow-card transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-volt text-volt-ink [--wax-light:#fff]">
              <Icon className="h-4 w-4">{action.icon}</Icon>
            </span>
            {action.label}
          </Link>
        ))}
      </nav>
    </div>
  )
}

function Legend({ items }: { items: { swatch: string; label: string; value: number }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-2">
      {items.map((item) => (
        <li
          key={item.label}
          className="inline-flex h-8 items-center gap-2 rounded-pill bg-surface-2 px-3 text-[12px] text-ink-secondary"
        >
          <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", item.swatch)} />
          {item.label}
          <span className="font-semibold tabular-nums text-ink-primary">
            {formatCount(item.value)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Headline for the week card: the busiest day, not the total (the KPI tile owns that). */
function BusiestDay({ points }: { points: { label: string; count: number }[] }) {
  const i = peakIndex(points.map((p) => p.count))
  const peak = i >= 0 ? points[i] : undefined
  return (
    <div className="mb-6 flex items-end gap-3">
      <p className="text-[40px] font-light leading-none tracking-[-0.03em] text-ink-primary">
        {peak ? peak.label : "—"}
      </p>
      <p className="mb-1 text-[13px] text-ink-muted">
        {peak ? (
          <>
            busiest day ·{" "}
            <span className="font-semibold tabular-nums text-ink-primary">
              {formatCount(peak.count)}
            </span>{" "}
            {peak.count === 1 ? "activity" : "activities"}
          </>
        ) : (
          "no activity logged yet"
        )}
      </p>
    </div>
  )
}

function ViewAll({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex h-9 items-center gap-1.5 rounded-pill border border-border px-4 text-[13px] font-semibold text-ink-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
    >
      {label}
      <Icon className="h-3.5 w-3.5">{ICONS.arrowUpRight}</Icon>
    </Link>
  )
}

function LoadingState() {
  return (
    <div aria-busy="true" aria-label="Loading overview" className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-12">
        <Skeleton className="h-[328px] rounded-card xl:col-span-5" />
        <div className="grid gap-4 sm:grid-cols-2 xl:col-span-7">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[156px] rounded-card" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-12">
        <Skeleton className="h-[340px] rounded-card xl:col-span-8" />
        <Skeleton className="h-[340px] rounded-card xl:col-span-4" />
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const overview = useQuery({
    queryKey: ["overview"],
    queryFn: ({ signal }) => getOverview(signal),
  })
  const data = overview.data
  const currency = data?.kpis.openPipelineValue.currency ?? "USD"
  const money = (v: number) => formatMoney(v, currency)

  return (
    <div className="mx-auto max-w-[1440px]">
      <Header />

      {overview.isPending ? <LoadingState /> : null}

      {overview.isError ? (
        <Card className="flex flex-wrap items-center justify-between gap-4" role="alert">
          <div>
            <p className="text-[15px] font-semibold text-ink-primary">
              We couldn&apos;t load your overview.
            </p>
            <p className="mt-1 text-sm text-ink-secondary">
              {overview.error instanceof Error ? overview.error.message : "Unexpected error."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void overview.refetch()}
            className="inline-flex h-10 items-center rounded-pill bg-brand px-5 text-sm font-semibold text-surface-1 hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          >
            Try again
          </button>
        </Card>
      ) : null}

      {data ? (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-12">
            <div className="xl:col-span-5">
              <PipelineHero
                value={money(data.kpis.openPipelineValue.value)}
                currency={currency}
                wonValue={money(data.goal.wonValue)}
                totalValue={money(data.goal.targetValue)}
                attained={data.goal.attained}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:col-span-7">
              <KpiTile
                tone="volt"
                label="Deals won"
                value={formatCount(data.kpis.dealsWonThisMonth.value)}
                delta={deltaChip(data.kpis.dealsWonThisMonth.delta)}
                caption="vs prior 30 days"
                icon={ICONS.won}
                href="/app/deals"
              />
              <KpiTile
                label="Revenue won"
                value={money(data.goal.wonValue)}
                delta={null}
                caption="Closed-won, last 30 days"
                icon={ICONS.money}
                href="/app/deals"
              />
              <KpiTile
                label="New contacts"
                value={formatCount(data.kpis.newContactsThisMonth.value)}
                delta={deltaChip(data.kpis.newContactsThisMonth.delta)}
                caption="vs prior 30 days"
                icon={ICONS.contacts}
                href="/app/people"
              />
              <KpiTile
                label="Activities"
                value={formatCount(data.kpis.activitiesThisWeek.value)}
                delta={deltaChip(data.kpis.activitiesThisWeek.delta)}
                caption="vs prior 7 days"
                icon={ICONS.activity}
                href="/app/activities"
              />
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Card className="xl:col-span-8" aria-labelledby="trend-title">
              <CardHeader
                id="trend-title"
                title="Deals created vs won"
                subtitle="Per day, last 30 days"
                action={
                  <Legend
                    items={[
                      {
                        swatch: "bg-series-1",
                        label: "Created",
                        value: data.trend.reduce((sum, p) => sum + p.created, 0),
                      },
                      {
                        swatch: "bg-series-2",
                        label: "Won",
                        value: data.trend.reduce((sum, p) => sum + p.won, 0),
                      },
                    ]}
                  />
                }
              />
              <TrendChart points={data.trend} />
            </Card>

            <Card className="flex flex-col xl:col-span-4" aria-labelledby="week-title">
              <CardHeader id="week-title" title="This week" subtitle="Activities logged per day" />
              <BusiestDay points={data.activityByDay} />
              <div className="mt-auto">
                <WeekChart points={data.activityByDay} />
              </div>
            </Card>
          </div>

          <div className="grid items-start gap-4 xl:grid-cols-12">
            <Card className="xl:col-span-8" aria-labelledby="deals-title">
              <CardHeader
                id="deals-title"
                title="Recent deals"
                subtitle="Latest changes across your pipeline"
                action={<ViewAll href="/app/deals" label="All deals" />}
              />
              <RecentDealsTable deals={data.recentDeals} />
            </Card>

            <Card className="xl:col-span-4" aria-labelledby="setup-title">
              <CardHeader
                id="setup-title"
                title="Set up your workspace"
                action={<ViewAll href="/app/settings/onboarding" label="Open" />}
              />
              <OnboardingChecklist compact />
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  )
}
