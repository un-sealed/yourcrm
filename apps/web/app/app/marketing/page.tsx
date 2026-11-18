"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Badge, ErrorState } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { ActionLink, Card, CardHeader, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import {
  CAMPAIGN_STATUS_LABEL,
  CAMPAIGN_STATUS_TONE,
  MARKETING_CAMPAIGN_STATUSES,
  type MarketingCampaignsListResponse,
  type MarketingSegmentsListResponse,
} from "./types"
import {
  DeliveryBar,
  MARKETING_ICONS,
  MetricTile,
  OverviewSkeleton,
} from "./_components/marketing-ui"
import { useWorkspaceAccess } from "@/lib/use-me"

/**
 * Marketing overview: a hub (spec §4 workspace) — delivery totals on the
 * night hero, campaign KPI tiles, then entry cards into the two workspaces
 * (`/app/marketing/campaigns`, `/app/marketing/segments`).
 */
export default function MarketingOverviewPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const [segments, setSegments] = useState<MarketingSegmentsListResponse | null>(null)
  const [campaigns, setCampaigns] = useState<MarketingCampaignsListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [segmentsRes, campaignsRes] = await Promise.all([
        apiFetchRaw<MarketingSegmentsListResponse>("/api/v1/marketing/segments?limit=1"),
        apiFetchRaw<MarketingCampaignsListResponse>("/api/v1/marketing/campaigns?limit=200"),
      ])
      setSegments(segmentsRes)
      setCampaigns(campaignsRes)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the marketing overview.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const header = (
    <PageHeader
      eyebrow="Engage"
      title="Marketing"
      description="Build audiences from your people and send campaigns to them."
      actions={
        canCreate ? (
          <ActionLink href="/app/marketing/campaigns/new" icon={PAGE_ICONS.plus}>
            New campaign
          </ActionLink>
        ) : null
      }
    />
  )

  if (error !== null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        {header}
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  if (loading || segments === null || campaigns === null) {
    return <OverviewSkeleton />
  }

  const countsByStatus = campaigns.data.reduce<Record<string, number>>((acc, campaign) => {
    acc[campaign.status] = (acc[campaign.status] ?? 0) + 1
    return acc
  }, {})
  const totals = campaigns.data.reduce(
    (acc, c) => ({
      recipients: acc.recipients + c.recipientCount,
      sent: acc.sent + c.sentCount,
      failed: acc.failed + c.failedCount,
    }),
    { recipients: 0, sent: 0, failed: 0 },
  )
  const partial = campaigns.pagination.nextCursor !== null
  const campaignTotal = `${campaigns.data.length.toLocaleString()}${partial ? "+" : ""}`
  const segmentTotal =
    segments.pagination.nextCursor === null
      ? String(segments.data.length)
      : `${segments.data.length}+`
  const inFlight = (countsByStatus.scheduled ?? 0) + (countsByStatus.sending ?? 0)
  const maxStatus = Math.max(1, ...MARKETING_CAMPAIGN_STATUSES.map((s) => countsByStatus[s] ?? 0))
  const scope = partial ? "Across your latest 200 campaigns" : "Across all campaigns"

  return (
    <div className="mx-auto max-w-[1440px]">
      {header}

      <div className="grid gap-4 lg:grid-cols-12">
        <section
          aria-labelledby="delivery-title"
          className="relative flex min-h-[328px] flex-col overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border md:p-7 lg:col-span-5"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-40 -left-16 h-80 w-[28rem] rounded-full bg-volt opacity-25 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full border border-white/[0.06]"
          />
          <p
            id="delivery-title"
            className="relative flex items-center gap-2 text-[14px] text-night-ink-muted"
          >
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
            Emails delivered
          </p>
          <p className="relative mt-4 text-[44px] font-light leading-none tracking-[-0.035em] md:text-[54px]">
            {totals.sent.toLocaleString()}
          </p>
          <p className="relative mt-2 text-[13px] text-night-ink-muted">
            of {totals.recipients.toLocaleString()} recipients · {scope.toLowerCase()}
          </p>
          <div className="relative mt-auto pt-7">
            <DeliveryBar
              tone="night"
              sent={totals.sent}
              failed={totals.failed}
              total={totals.recipients}
              label="Share of recipients emailed"
            />
            {canCreate ? (
              <div className="mt-6 flex flex-wrap gap-2.5">
                <Link
                  href="/app/marketing/campaigns/new"
                  className="inline-flex h-11 items-center gap-2 rounded-pill bg-volt px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt focus-visible:ring-offset-2 focus-visible:ring-offset-night"
                >
                  Compose a campaign
                  <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
                </Link>
                <Link
                  href="/app/marketing/segments/new"
                  className="inline-flex h-11 items-center gap-2 rounded-pill border border-night-border px-5 text-sm font-semibold text-night-ink transition-colors hover:bg-night-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt focus-visible:ring-offset-2 focus-visible:ring-offset-night"
                >
                  Build a segment
                </Link>
              </div>
            ) : null}
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
          <MetricTile
            tone="volt"
            label="Campaigns"
            value={campaignTotal}
            caption="Drafts, scheduled and sent"
            icon={MARKETING_ICONS.campaign}
            href="/app/marketing/campaigns"
          />
          <MetricTile
            label="Audiences"
            value={segmentTotal}
            caption="Saved segments over people"
            icon={MARKETING_ICONS.segment}
            href="/app/marketing/segments"
          />
          <MetricTile
            label="In flight"
            value={inFlight.toLocaleString()}
            caption="Scheduled or sending now"
            icon={MARKETING_ICONS.clock}
            href="/app/marketing/campaigns"
          />
          <MetricTile
            label="Failed sends"
            value={totals.failed.toLocaleString()}
            caption={scope}
            icon={MARKETING_ICONS.send}
            href="/app/marketing/campaigns"
          />
        </div>

        <Card className="lg:col-span-7" aria-labelledby="campaigns-card-title">
          <CardHeader
            id="campaigns-card-title"
            title="Campaigns"
            subtitle="Compose, schedule and send email to a segment."
            action={
              <ActionLink href="/app/marketing/campaigns" variant="outline">
                View campaigns
              </ActionLink>
            }
          />
          <ul className="flex flex-col gap-3">
            {MARKETING_CAMPAIGN_STATUSES.map((status) => {
              const count = countsByStatus[status] ?? 0
              return (
                <li
                  key={status}
                  className="grid grid-cols-[96px_minmax(0,1fr)_40px] items-center gap-3"
                >
                  <Badge tone={CAMPAIGN_STATUS_TONE[status]}>{CAMPAIGN_STATUS_LABEL[status]}</Badge>
                  <span
                    aria-hidden="true"
                    className="hatch flex h-2.5 overflow-hidden rounded-pill bg-surface-2"
                  >
                    {count > 0 ? (
                      <span
                        className="h-full rounded-pill bg-brand"
                        style={{ width: `max(4px, ${(count / maxStatus) * 100}%)` }}
                      />
                    ) : null}
                  </span>
                  <span className="text-right text-sm font-semibold tabular-nums text-ink-primary">
                    {count}
                  </span>
                </li>
              )
            })}
          </ul>
        </Card>

        <Card className="flex flex-col lg:col-span-5" aria-labelledby="segments-card-title">
          <CardHeader
            id="segments-card-title"
            title="Segments"
            subtitle="Saved audiences (filters over people)"
            action={
              <ActionLink href="/app/marketing/segments" variant="outline">
                View segments
              </ActionLink>
            }
          />
          <div className="flex flex-1 flex-col justify-between gap-5 rounded-[16px] bg-surface-2 p-5">
            <div className="flex items-start gap-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-1 text-ink-primary">
                <Icon>{MARKETING_ICONS.segment}</Icon>
              </span>
              <p className="text-sm leading-relaxed text-ink-secondary">
                A segment is a saved filter over people. Campaigns target one segment and only email
                people who consented.
              </p>
            </div>
            {canCreate ? (
              <Link
                href="/app/marketing/segments/new"
                className="inline-flex items-center gap-1.5 self-start text-sm font-semibold text-ink-primary hover:underline"
              >
                Create a segment
                <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
              </Link>
            ) : null}
          </div>
        </Card>
      </div>
    </div>
  )
}
