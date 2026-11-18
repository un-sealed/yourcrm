"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams } from "next/navigation"
import {
  Button,
  ConfirmDialog,
  DatePicker,
  ErrorState,
  Field,
  RecordHeader,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { DeliveryBar, DetailPageSkeleton, MARKETING_ICONS } from "../../_components/marketing-ui"
import { CAMPAIGN_STATUS_LABEL, CAMPAIGN_STATUS_TONE, type MarketingCampaign } from "../../types"
import { useWorkspaceAccess } from "@/lib/use-me"

const EDITABLE_STATUSES = new Set(["draft", "scheduled"])

/**
 * Campaign detail: properties, counts, and the status-driven primary
 * actions (schedule / send / cancel). Sending is deliberately behind a
 * confirmation dialog — it is bulk, external and, once batches start,
 * cannot be undone for people already emailed.
 */
export default function MarketingCampaignDetailPage() {
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const params = useParams<{ id: string }>()
  const id = params.id
  const [campaign, setCampaign] = useState<MarketingCampaign | null>(null)
  const [scheduledAt, setScheduledAt] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [confirmSend, setConfirmSend] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<MarketingCampaign>(`/api/v1/marketing/campaigns/${id}`)
      setCampaign(data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this campaign.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const schedule = async () => {
    if (scheduledAt === "") return
    setWorking(true)
    try {
      const updated = await apiFetch<MarketingCampaign>(
        `/api/v1/marketing/campaigns/${id}/schedule`,
        { method: "POST", body: { scheduledAt: new Date(scheduledAt).toISOString() } },
      )
      setCampaign(updated)
      toast({ title: "Campaign scheduled" })
    } catch (err) {
      toast({
        title: "Schedule failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setWorking(false)
    }
  }

  const send = async () => {
    setWorking(true)
    try {
      const updated = await apiFetch<MarketingCampaign>(`/api/v1/marketing/campaigns/${id}/send`, {
        method: "POST",
      })
      setCampaign(updated)
      setConfirmSend(false)
      toast({
        title: "Campaign sending",
        description: "Consent-filtered recipients are being emailed in the background.",
      })
    } catch (err) {
      toast({
        title: "Send failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setWorking(false)
    }
  }

  const cancel = async () => {
    setWorking(true)
    try {
      const updated = await apiFetch<MarketingCampaign>(
        `/api/v1/marketing/campaigns/${id}/cancel`,
        { method: "POST" },
      )
      setCampaign(updated)
      setConfirmCancel(false)
      toast({ title: "Campaign cancelled" })
    } catch (err) {
      toast({
        title: "Cancel failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setWorking(false)
    }
  }

  if (loading) {
    return <DetailPageSkeleton label="Loading campaign" />
  }

  if (error !== null || campaign === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/marketing/campaigns" label="Campaigns" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This campaign does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const editable = EDITABLE_STATUSES.has(campaign.status)
  const sentPct =
    campaign.recipientCount > 0
      ? Math.round((campaign.sentCount / campaign.recipientCount) * 100)
      : 0

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing/campaigns" label="Campaigns" className="mb-4" />

      <RecordHero
        name={campaign.name}
        actions={
          editable ? (
            <>
              {access.can("send_external") ? (
                <QuickAction
                  label="Send now"
                  icon={MARKETING_ICONS.send}
                  onClick={() => {
                    if (!working) setConfirmSend(true)
                  }}
                />
              ) : null}
              <span className="ml-auto" />
              {canUpdate ? (
                <QuickAction
                  label="Cancel"
                  icon={<path d="M18 6 6 18M6 6l12 12" />}
                  tone="danger"
                  onClick={() => {
                    if (!working) setConfirmCancel(true)
                  }}
                />
              ) : null}
            </>
          ) : undefined
        }
      >
        <RecordHeader
          title={campaign.name}
          subtitle={campaign.subject}
          status={{
            label: CAMPAIGN_STATUS_LABEL[campaign.status],
            tone: CAMPAIGN_STATUS_TONE[campaign.status],
          }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <>
            <section
              aria-labelledby="delivery-title"
              className="relative overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border md:p-7"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-40 -left-16 h-80 w-[28rem] rounded-full bg-volt opacity-25 blur-3xl"
              />
              <div className="relative flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="delivery-title"
                  className="flex items-center gap-2 text-[14px] font-normal text-night-ink-muted"
                >
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
                  Delivery
                </h2>
                <span className="rounded-pill border border-night-border bg-night-2 px-2.5 py-1 text-[11px] font-semibold tabular-nums tracking-wide text-night-ink">
                  {sentPct}% sent
                </span>
              </div>
              <dl className="relative mt-5 grid grid-cols-3 gap-4">
                {[
                  { label: "Recipients", value: campaign.recipientCount },
                  { label: "Sent", value: campaign.sentCount },
                  { label: "Failed", value: campaign.failedCount },
                ].map((stat) => (
                  <div key={stat.label}>
                    <dt className="text-[13px] text-night-ink-muted">{stat.label}</dt>
                    <dd className="mt-2 text-[34px] font-light leading-none tracking-[-0.03em] md:text-[44px]">
                      {stat.value.toLocaleString()}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="relative mt-7">
                <DeliveryBar
                  tone="night"
                  sent={campaign.sentCount}
                  failed={campaign.failedCount}
                  total={campaign.recipientCount}
                  label="Share of recipients emailed"
                />
              </div>
            </section>

            <Card aria-labelledby="content-title">
              <CardHeader id="content-title" title="Content" subtitle="Plain-text body" />
              {campaign.bodyText ? (
                <p className="max-w-[70ch] whitespace-pre-wrap rounded-[16px] bg-surface-2 p-5 text-[15px] leading-relaxed text-ink-primary">
                  {campaign.bodyText}
                </p>
              ) : (
                <p className="text-sm text-ink-muted">No plain-text body.</p>
              )}
            </Card>
          </>
        }
        side={
          <>
            {editable && canUpdate ? (
              <Card aria-labelledby="schedule-title">
                <CardHeader
                  id="schedule-title"
                  title="Schedule"
                  subtitle="Pick a time to send automatically."
                />
                <div className="flex flex-col gap-3">
                  <Field label="Schedule a send time" htmlFor="campaign-schedule">
                    <DatePicker
                      id="campaign-schedule"
                      value={scheduledAt}
                      onChange={(event) => setScheduledAt(event.currentTarget.value)}
                    />
                  </Field>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={working || scheduledAt === ""}
                    onClick={() => void schedule()}
                  >
                    Save schedule
                  </Button>
                </div>
              </Card>
            ) : null}
            <Card aria-labelledby="details-title">
              <CardHeader id="details-title" title="Details" />
              <PropertyList
                items={[
                  { label: "Status", value: CAMPAIGN_STATUS_LABEL[campaign.status] },
                  {
                    label: "Scheduled for",
                    value:
                      campaign.scheduledAt === null
                        ? "Not scheduled"
                        : new Date(campaign.scheduledAt).toLocaleString(),
                  },
                  {
                    label: "Sent at",
                    value:
                      campaign.sentAt === null
                        ? "Not sent"
                        : new Date(campaign.sentAt).toLocaleString(),
                  },
                  { label: "Created", value: new Date(campaign.createdAt).toLocaleDateString() },
                  {
                    label: "Last updated",
                    value: new Date(campaign.updatedAt).toLocaleDateString(),
                  },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmSend}
        onOpenChange={setConfirmSend}
        title={`Send "${campaign.name}" now?`}
        description="This emails every consenting, subscribed person in the target segment. People who unsubscribed or never opted in are excluded automatically and cannot be re-added by resending."
        confirmLabel="Send"
        danger
        loading={working}
        onConfirm={() => void send()}
      />
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title={`Cancel "${campaign.name}"?`}
        description="The campaign will not be sent. You can duplicate it later by creating a new campaign."
        confirmLabel="Cancel campaign"
        danger
        loading={working}
        onConfirm={() => void cancel()}
      />
    </div>
  )
}
