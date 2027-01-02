"use client"

import { useCallback, useEffect, useState } from "react"
import { Button, Checkbox, ErrorState, Field, Skeleton, TextField, toast } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { Card, FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { TimezoneSelect } from "@/components/timezone-select"
import { InsetHead, InsetTable, Th } from "../admin-kit"
import {
  DEFAULT_CHANNEL_TOGGLES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  categoryLabel,
  resolveChannels,
  type NotificationChannel,
  type NotificationChannelToggles,
  type NotificationPreference,
} from "../../notifications/types"

/**
 * Notification preferences (spec 43-notifications §"Email notification
 * preferences" / "Per-event preferences" / "Quiet hours"). Enforcement
 * happens server-side at send time
 * (`packages/crm/src/notifications/service.ts` `create()`) — this page only
 * edits the preference row; it is not itself a security boundary.
 */
export default function NotificationPreferencesPage() {
  const [categories, setCategories] = useState<Record<string, NotificationChannelToggles>>({})
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false)
  const [quietHoursStart, setQuietHoursStart] = useState("22:00")
  const [quietHoursEnd, setQuietHoursEnd] = useState("07:00")
  const [timezone, setTimezone] = useState("UTC")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const pref = await apiFetch<NotificationPreference | null>(
        "/api/v1/notifications/preferences",
      )
      const next: Record<string, NotificationChannelToggles> = {}
      for (const category of NOTIFICATION_CATEGORIES)
        next[category] = resolveChannels(pref, category)
      setCategories(next)
      if (pref) {
        setQuietHoursEnabled(pref.quietHoursEnabled)
        setQuietHoursStart(pref.quietHoursStart ?? "22:00")
        setQuietHoursEnd(pref.quietHoursEnd ?? "07:00")
        setTimezone(pref.timezone)
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load notification preferences.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggleChannel = (category: string, channel: NotificationChannel, value: boolean) => {
    setCategories((prev) => ({
      ...prev,
      [category]: { ...(prev[category] ?? DEFAULT_CHANNEL_TOGGLES), [channel]: value },
    }))
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiFetch("/api/v1/notifications/preferences", {
        method: "PUT",
        body: {
          categories,
          quietHoursEnabled,
          quietHoursStart: quietHoursEnabled ? quietHoursStart : null,
          quietHoursEnd: quietHoursEnabled ? quietHoursEnd : null,
          timezone: timezone.trim() === "" ? "UTC" : timezone.trim(),
        },
      })
      toast({ title: "Notification preferences saved" })
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const header = (
    <PageHeader
      back={{ href: "/app/settings", label: "Settings" }}
      title="Notification preferences"
      description="Choose which events notify you, and when to stay quiet. In-app is the only channel delivered today — email, push and SMS are saved but not sent yet."
    />
  )

  if (loading) {
    return (
      <div
        className="mx-auto flex w-full max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading notification preferences"
      >
        <div className="flex flex-col gap-2 pb-5 pt-1">
          <Skeleton className="h-8 w-28 rounded-pill" />
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-4 w-full max-w-lg" />
        </div>
        <Skeleton className="h-[360px] w-full rounded-card" />
        <Skeleton className="h-[200px] w-full rounded-card" />
      </div>
    )
  }

  if (error !== null) {
    return (
      <FormPage>
        {header}
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </FormPage>
    )
  }

  return (
    <FormPage>
      {header}
      <form onSubmit={save}>
        <FormCard>
          <FormSection
            title="Categories"
            description="Pick a channel for each kind of event. Channels marked “soon” are saved for later."
          >
            <section aria-label="Categories">
              <InsetTable caption="Notification channels per category">
                <InsetHead>
                  <Th>Category</Th>
                  {NOTIFICATION_CHANNELS.map((channel) => (
                    <th
                      key={channel.key}
                      scope="col"
                      className="whitespace-nowrap px-3 py-3 text-center text-[12px] font-medium text-ink-muted"
                    >
                      {channel.label}
                      {!channel.deliverable ? (
                        <span className="ml-1 font-normal">(soon)</span>
                      ) : null}
                    </th>
                  ))}
                </InsetHead>
                <tbody>
                  {NOTIFICATION_CATEGORIES.map((category) => {
                    const toggles = categories[category] ?? DEFAULT_CHANNEL_TOGGLES
                    return (
                      <tr key={category} className="h-[52px] border-b border-border last:border-0">
                        <td className="px-4 py-2 font-medium text-ink-primary">
                          {categoryLabel(category)}
                        </td>
                        {NOTIFICATION_CHANNELS.map((channel) => (
                          <td key={channel.key} className="px-3 py-2 text-center">
                            <Checkbox
                              aria-label={`${categoryLabel(category)} — ${channel.label}`}
                              checked={toggles[channel.key]}
                              disabled={!channel.deliverable}
                              onChange={(e) =>
                                toggleChannel(category, channel.key, e.currentTarget.checked)
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </InsetTable>
            </section>
          </FormSection>

          <FormSection
            title="Quiet hours"
            description="No in-app notifications are created during this window, evaluated in your timezone below."
          >
            <section aria-label="Quiet hours" className="flex flex-col gap-4">
              <div className="flex items-center gap-2.5 rounded-[16px] bg-surface-2 px-4 py-3">
                <Checkbox
                  id="quiet-hours-enabled"
                  checked={quietHoursEnabled}
                  onChange={(e) => setQuietHoursEnabled(e.currentTarget.checked)}
                />
                <label
                  htmlFor="quiet-hours-enabled"
                  className="text-sm font-semibold text-ink-primary"
                >
                  Enable quiet hours
                </label>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Starts" htmlFor="quiet-hours-start">
                  <TextField
                    id="quiet-hours-start"
                    type="time"
                    value={quietHoursStart}
                    disabled={!quietHoursEnabled}
                    onChange={(e) => setQuietHoursStart(e.currentTarget.value)}
                  />
                </Field>
                <Field label="Ends" htmlFor="quiet-hours-end">
                  <TextField
                    id="quiet-hours-end"
                    type="time"
                    value={quietHoursEnd}
                    disabled={!quietHoursEnabled}
                    onChange={(e) => setQuietHoursEnd(e.currentTarget.value)}
                  />
                </Field>
              </div>
              <Field label="Timezone" htmlFor="quiet-hours-timezone">
                <TimezoneSelect
                  inputId="quiet-hours-timezone"
                  value={timezone}
                  disabled={!quietHoursEnabled}
                  onChange={setTimezone}
                />
              </Field>
            </section>
          </FormSection>
        </FormCard>

        <FormActions>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save preferences"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}
