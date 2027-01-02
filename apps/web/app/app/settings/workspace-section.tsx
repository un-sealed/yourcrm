"use client"

import { useCallback, useEffect, useState } from "react"
import { Button, ErrorState, Field, Select, Skeleton, TextField, cn } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { Card, FormActions, FormCard, FormRail, FormSection } from "@/components/page"
import { TimezoneSelect } from "@/components/timezone-select"
import { Notice } from "./admin-kit"
import type { WorkspaceSettings } from "./types"

/**
 * Workspace profile form (spec 40 §3: localization, branding).
 *
 * These fields live on the `workspaces` row, not in a parallel settings
 * table, so "the workspace" and "the workspace's settings" can never drift.
 * Validation is duplicated deliberately: HTML constraints for immediate
 * feedback, zod on the server for the decision.
 */

const CURRENCIES = ["USD", "EUR", "GBP", "INR", "AUD", "CAD", "SGD", "AED"]
const DATE_FORMATS = ["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "D MMM YYYY"]

type FormState = {
  name: string
  timezone: string
  currency: string
  dateFormat: string
  logoUrl: string
  brandColor: string
  supportEmail: string
  recordVisibility: "own" | "workspace"
}

/**
 * Record visibility choices. Owners and admins always see everything; this
 * decides what members and viewers see — on every screen, in search, on the
 * dashboard, in reports and in AI answers alike.
 */
const VISIBILITY_OPTIONS = [
  {
    value: "own",
    title: "Members see only their own records",
    description:
      "People, companies, deals, leads, tasks and activities they own, created or are assigned. Recommended.",
  },
  {
    value: "workspace",
    title: "Everyone sees all records",
    description: "Every member can open every record in the workspace.",
  },
] as const

function toForm(settings: WorkspaceSettings): FormState {
  return {
    name: settings.name,
    timezone: settings.timezone,
    currency: settings.currency,
    dateFormat: settings.dateFormat,
    logoUrl: settings.logoUrl ?? "",
    brandColor: settings.brandColor ?? "",
    supportEmail: settings.supportEmail ?? "",
    recordVisibility: settings.recordVisibility ?? "own",
  }
}

export function WorkspaceSection() {
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<WorkspaceSettings>("/api/v1/settings/workspace")
      setSettings(data)
      setForm(toForm(data))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the workspace profile.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const update = (patch: Partial<FormState>) => {
    setSaved(false)
    setForm((current) => (current === null ? current : { ...current, ...patch }))
  }

  const dirty =
    form !== null && settings !== null && JSON.stringify(form) !== JSON.stringify(toForm(settings))

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!form) return
    setSaving(true)
    setError(null)
    try {
      const updated = await apiFetch<WorkspaceSettings>("/api/v1/settings/workspace", {
        method: "PATCH",
        body: {
          name: form.name,
          timezone: form.timezone,
          currency: form.currency,
          dateFormat: form.dateFormat,
          logoUrl: form.logoUrl.trim() === "" ? null : form.logoUrl.trim(),
          brandColor: form.brandColor.trim() === "" ? null : form.brandColor.trim(),
          supportEmail: form.supportEmail.trim() === "" ? null : form.supportEmail.trim(),
          recordVisibility: form.recordVisibility,
        },
      })
      setSettings(updated)
      setForm(toForm(updated))
      setSaved(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The workspace could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div
        className="rounded-card bg-surface-1 p-5 shadow-card md:p-7"
        aria-busy="true"
        aria-label="Loading workspace profile"
      >
        <div className="grid gap-5 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-40" />
          </div>
          <div className="flex flex-col gap-4">
            <Skeleton className="h-10 w-full rounded-ctl" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-10 rounded-ctl" />
              <Skeleton className="h-10 rounded-ctl" />
            </div>
            <Skeleton className="h-10 w-full rounded-ctl" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null && form === null) {
    return (
      <Card>
        <ErrorState message={error} onRetry={() => void load()} />
      </Card>
    )
  }

  if (form === null) return null

  return (
    <FormRail>
      <form onSubmit={save} noValidate>
        {error !== null || saved ? (
          <div className="mb-4 flex flex-col gap-2">
            {error !== null ? <Notice tone="error">{error}</Notice> : null}
            {saved ? <Notice tone="success">Workspace settings saved.</Notice> : null}
          </div>
        ) : null}

        <FormCard>
          <FormSection title="Profile" description="The name everyone in this workspace sees.">
            <Field label="Workspace name" htmlFor="workspace-name" required>
              <TextField
                id="workspace-name"
                value={form.name}
                maxLength={255}
                required
                onChange={(e) => update({ name: e.currentTarget.value })}
              />
            </Field>
          </FormSection>

          <FormSection
            title="Localization"
            description="Defaults for times, money and dates across the app."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Timezone" htmlFor="workspace-timezone">
                <TimezoneSelect
                  inputId="workspace-timezone"
                  value={form.timezone}
                  onChange={(timezone) => update({ timezone })}
                />
              </Field>
              <Field label="Currency" htmlFor="workspace-currency">
                <Select
                  id="workspace-currency"
                  value={form.currency}
                  options={CURRENCIES.map((code) => ({ value: code, label: code }))}
                  onChange={(e) => update({ currency: e.currentTarget.value })}
                />
              </Field>
            </div>
            <Field
              label="Date format"
              htmlFor="workspace-date-format"
              hint="How dates are displayed across the app."
            >
              <Select
                id="workspace-date-format"
                value={form.dateFormat}
                options={DATE_FORMATS.map((format) => ({ value: format, label: format }))}
                onChange={(e) => update({ dateFormat: e.currentTarget.value })}
              />
            </Field>
          </FormSection>

          <FormSection
            title="Branding"
            description="Shown on customer-facing pages like the portal and booking links."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Brand colour"
                htmlFor="workspace-brand-color"
                hint="Hex value, e.g. #2563eb"
              >
                <TextField
                  id="workspace-brand-color"
                  value={form.brandColor}
                  placeholder="#2563eb"
                  pattern="#[0-9a-fA-F]{6}"
                  onChange={(e) => update({ brandColor: e.currentTarget.value })}
                />
              </Field>
              <Field label="Support email" htmlFor="workspace-support-email">
                <TextField
                  id="workspace-support-email"
                  type="email"
                  value={form.supportEmail}
                  placeholder="support@example.com"
                  onChange={(e) => update({ supportEmail: e.currentTarget.value })}
                />
              </Field>
            </div>
            <Field label="Logo URL" htmlFor="workspace-logo">
              <TextField
                id="workspace-logo"
                type="url"
                value={form.logoUrl}
                placeholder="https://example.com/logo.png"
                onChange={(e) => update({ logoUrl: e.currentTarget.value })}
              />
            </Field>
          </FormSection>

          <FormSection
            title="Data access"
            description="What members and viewers can see. Owners and admins always see every record. Applies everywhere — screens, search, dashboard, reports and AI answers."
          >
            <div
              role="radiogroup"
              aria-label="Record visibility"
              className="grid gap-2 md:grid-cols-2"
            >
              {VISIBILITY_OPTIONS.map((option) => {
                const selected = form.recordVisibility === option.value
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer gap-3 rounded-[18px] p-4 transition-colors focus-within:ring-2 focus-within:ring-border-strong",
                      selected
                        ? "bg-volt-soft ring-1 ring-inset ring-volt"
                        : "bg-surface-2 hover:bg-border/60",
                    )}
                  >
                    <input
                      type="radio"
                      name="record-visibility"
                      value={option.value}
                      checked={selected}
                      onChange={() => update({ recordVisibility: option.value })}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full",
                        selected ? "bg-brand" : "bg-surface-1 ring-1 ring-inset ring-border-strong",
                      )}
                    >
                      {selected ? <span className="h-2 w-2 rounded-full bg-surface-1" /> : null}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold text-ink-primary">
                        {option.title}
                      </span>
                      <span className="mt-0.5 block text-[13px] leading-snug text-ink-secondary">
                        {option.description}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          </FormSection>
        </FormCard>

        <FormActions>
          {dirty ? (
            <span className="mr-auto pl-3 text-[13px] text-ink-muted">
              You have unsaved changes.
            </span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            disabled={!dirty || saving}
            onClick={() => settings !== null && setForm(toForm(settings))}
          >
            Discard
          </Button>
          <Button type="submit" disabled={!dirty || saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </FormActions>
      </form>
    </FormRail>
  )
}
