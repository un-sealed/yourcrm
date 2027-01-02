"use client"

import { RequireWorkspaceAccess } from "@/components/access-gate"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
import { Card, CardHeader, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import { CodeBlock, InsetHead, InsetTable, Notice, Td, Th, Tr } from "../settings/admin-kit"
import { ConnectAssistant } from "./connect-assistant"
import {
  describeApiKey,
  canReplay,
  deliveryStatusLabel,
  deliveryStatusTone,
  describeAttempt,
  groupEventsByDomain,
  keyUseLabel,
  subscriptionStatusLabel,
  subscriptionStatusTone,
  toggleEventName,
  type Paginated,
  type PublicApiKey,
  type PublicApiKeyCreated,
  type SubscribableEvent,
  type WebhookDelivery,
  type WebhookSubscription,
  type WebhookSubscriptionCreated,
} from "./types"

/**
 * API & webhooks (spec 32-api-webhooks, P0).
 *
 * Admin-only in the API (`requirePermission(..., "admin")`), so a member
 * sees the forbidden state rather than a hidden button — UI hiding is not
 * a security boundary.
 *
 * Secrets are WRITE-ONCE here. Creating a subscription or a key returns
 * the value one time and the page shows it in a copy-me panel; after that
 * there is no affordance to reveal it, because there is no endpoint behind
 * one. The list views can only ever render the masked hint and the last
 * four characters.
 */

const BASE = "/api/v1/api-webhooks"

type TabValue = "subscriptions" | "deliveries" | "keys" | "assistants"

type Reveal = { title: string; value: string; note: string }

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return fallback
}

function formatWhen(value: string | null | undefined): string {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString()
}

/** What the key may do, or that it does not work any more, and why. */
function ApiKeyState({ apiKey }: { apiKey: PublicApiKey }) {
  const { label, tone, reason } = describeApiKey(apiKey)
  return (
    <div className="flex max-w-[28ch] flex-col items-start gap-1">
      <Badge tone={tone}>{label}</Badge>
      {reason === null ? null : <span className="text-xs text-ink-secondary">{reason}</span>}
    </div>
  )
}

/** Owner/admin only — every endpoint behind this page requires `admin`. */
export default function ApiWebhooksPage() {
  return (
    <RequireWorkspaceAccess action="admin" title="API & webhooks" eyebrow="Settings">
      <ApiWebhooksContent />
    </RequireWorkspaceAccess>
  )
}

function ApiWebhooksContent() {
  const [tab, setTab] = useState<TabValue>("subscriptions")
  const [events, setEvents] = useState<SubscribableEvent[]>([])
  const [subscriptions, setSubscriptions] = useState<WebhookSubscription[]>([])
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([])
  const [keys, setKeys] = useState<PublicApiKey[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [reveal, setReveal] = useState<Reveal | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [hookErrors, setHookErrors] = useState<{ name?: string; targetUrl?: string }>({})
  const [submitting, setSubmitting] = useState(false)

  const [subscriptionDraft, setSubscriptionDraft] = useState<{
    name: string
    targetUrl: string
    description: string
    eventNames: string[]
  } | null>(null)
  const [keyDraft, setKeyDraft] = useState<{ name: string; role: string } | null>(null)
  /** Kept here because it cannot be shown again once the tab is gone. */
  const [assistantKey, setAssistantKey] = useState<PublicApiKeyCreated | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<WebhookSubscription | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<PublicApiKey | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [catalogue, subs, log, issued] = await Promise.all([
        apiFetch<SubscribableEvent[]>(`${BASE}/events`),
        apiFetchRaw<Paginated<WebhookSubscription>>(`${BASE}/subscriptions?limit=100`),
        apiFetchRaw<Paginated<WebhookDelivery>>(`${BASE}/deliveries?limit=50`),
        apiFetchRaw<Paginated<PublicApiKey>>(`${BASE}/keys?limit=100`),
      ])
      setEvents(catalogue)
      setSubscriptions(subs.data)
      setDeliveries(log.data)
      setKeys(issued.data)
    } catch (err) {
      setError(messageOf(err, "Could not load API keys and webhooks."))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const eventGroups = useMemo(() => groupEventsByDomain(events), [events])
  const eventLabels = useMemo(
    () => new Map(events.map((event) => [event.name, event.label])),
    [events],
  )
  const subscriptionsById = useMemo(
    () => new Map(subscriptions.map((row) => [row.id, row])),
    [subscriptions],
  )

  const submitSubscription = async () => {
    if (!subscriptionDraft) return
    setSubmitting(true)
    setFormError(null)
    setHookErrors({})
    try {
      if (subscriptionDraft.eventNames.length === 0) {
        throw new Error("Choose at least one event to send.")
      }
      const created = await apiFetch<WebhookSubscriptionCreated>(`${BASE}/subscriptions`, {
        method: "POST",
        body: {
          name: subscriptionDraft.name.trim(),
          targetUrl: subscriptionDraft.targetUrl.trim(),
          description:
            subscriptionDraft.description.trim() === ""
              ? null
              : subscriptionDraft.description.trim(),
          eventNames: subscriptionDraft.eventNames,
        },
      })
      setSubscriptionDraft(null)
      setReveal({
        title: `Signing secret for ${created.subscription.name}`,
        value: created.signingSecret,
        note: "Copy it now. It is encrypted before storage and cannot be shown again — only rotated.",
      })
      await load()
    } catch (err) {
      const name = fieldErrorOf(err, "name")
      const targetUrl = fieldErrorOf(err, "targetUrl")
      setHookErrors({ name, targetUrl })
      if (name === undefined && targetUrl === undefined)
        setFormError(messageOf(err, "Could not create this subscription."))
    } finally {
      setSubmitting(false)
    }
  }

  const rotateSecret = async (subscription: WebhookSubscription) => {
    setBusyId(subscription.id)
    try {
      const rotated = await apiFetch<WebhookSubscriptionCreated>(
        `${BASE}/subscriptions/${subscription.id}/secret`,
        { method: "POST" },
      )
      setReveal({
        title: `New signing secret for ${subscription.name}`,
        value: rotated.signingSecret,
        note: "The previous secret stopped working immediately. Update the subscriber now.",
      })
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not rotate the signing secret."))
    } finally {
      setBusyId(null)
    }
  }

  const setActive = async (subscription: WebhookSubscription, active: boolean) => {
    setBusyId(subscription.id)
    try {
      await apiFetch<WebhookSubscription>(`${BASE}/subscriptions/${subscription.id}`, {
        method: "PATCH",
        body: { active },
      })
      setNotice(`${subscription.name} ${active ? "resumed" : "paused"}.`)
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not update this subscription."))
    } finally {
      setBusyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setSubmitting(true)
    try {
      await apiFetch<{ deleted: boolean }>(`${BASE}/subscriptions/${deleteTarget.id}`, {
        method: "DELETE",
      })
      setNotice(`${deleteTarget.name} deleted. Its delivery history is kept.`)
      setDeleteTarget(null)
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not delete this subscription."))
    } finally {
      setSubmitting(false)
    }
  }

  const replay = async (delivery: WebhookDelivery) => {
    setBusyId(delivery.id)
    try {
      await apiFetch<WebhookDelivery>(`${BASE}/deliveries/${delivery.id}/replay`, {
        method: "POST",
      })
      setNotice("Replay queued as a new delivery.")
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not replay this delivery."))
    } finally {
      setBusyId(null)
    }
  }

  const submitKey = async () => {
    if (!keyDraft) return
    setSubmitting(true)
    setFormError(null)
    try {
      const created = await apiFetch<PublicApiKeyCreated>(`${BASE}/keys`, {
        method: "POST",
        body: { name: keyDraft.name.trim(), role: keyDraft.role },
      })
      setKeyDraft(null)
      setReveal({
        title: `API key ${created.apiKey.name}`,
        value: created.key,
        note: "Copy it now. Only a hash is stored, so this is the only time it can be shown.",
      })
      await load()
    } catch (err) {
      setFormError(messageOf(err, "Could not create this API key."))
    } finally {
      setSubmitting(false)
    }
  }

  const confirmRevoke = async () => {
    if (!revokeTarget) return
    setSubmitting(true)
    try {
      await apiFetch<PublicApiKey>(`${BASE}/keys/${revokeTarget.id}`, { method: "DELETE" })
      setNotice(`${revokeTarget.name} revoked. Requests using it now fail immediately.`)
      setRevokeTarget(null)
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not revoke this key."))
    } finally {
      setSubmitting(false)
    }
  }

  const openNewKey = () => {
    setFormError(null)
    setKeyDraft({ name: "", role: "viewer" })
  }
  const openNewSubscription = () => {
    setFormError(null)
    setHookErrors({})
    setSubscriptionDraft({ name: "", targetUrl: "", description: "", eventNames: [] })
  }

  const header = (
    <PageHeader
      eyebrow="Settings"
      title="API & webhooks"
      description="Send signed events to your own HTTPS endpoints, issue API keys for scripts and services, and connect AI assistants. Secrets are shown once at creation and stored hashed or encrypted — they can be replaced, never read back."
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => void load()}
            disabled={loading}
          >
            Refresh
          </Button>
          {tab === "keys" ? (
            <Button type="button" size="lg" onClick={openNewKey}>
              <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
              New API key
            </Button>
          ) : tab === "assistants" ? null : (
            <Button type="button" size="lg" onClick={openNewSubscription}>
              <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
              New subscription
            </Button>
          )}
        </>
      }
    />
  )

  if (error !== null && !loading && subscriptions.length === 0 && keys.length === 0) {
    return (
      <div className="mx-auto max-w-[1440px]">
        {header}
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const subscriptionsPanel = (
    <Card aria-label="Webhook subscriptions">
      <CardHeader
        title="Webhook subscriptions"
        subtitle="Endpoints that receive a signed POST for every event they subscribe to."
      />
      {loading ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-[104px] w-full rounded-[16px]" />
          ))}
        </div>
      ) : subscriptions.length === 0 ? (
        <EmptyState
          title="No webhook subscriptions yet"
          description="Point Unsealed CRM at an HTTPS endpoint and it will POST a signed copy of every event you choose."
          action={
            <Button type="button" onClick={openNewSubscription}>
              Add a subscription
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {subscriptions.map((subscription) => (
            <li key={subscription.id} className="rounded-[16px] bg-surface-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-ink-primary">{subscription.name}</h3>
                    <Badge tone={subscriptionStatusTone(subscription)}>
                      {subscriptionStatusLabel(subscription)}
                    </Badge>
                  </div>
                  <p className="break-all font-mono text-xs text-ink-secondary">
                    {subscription.targetUrl}
                  </p>
                  <p className="text-xs text-ink-muted">
                    Signing secret {subscription.secretHint ?? "—"} · last delivery{" "}
                    {formatWhen(subscription.lastDeliveryAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyId === subscription.id}
                    onClick={() => void setActive(subscription, !subscription.active)}
                  >
                    {subscription.active ? "Pause" : "Resume"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyId === subscription.id}
                    onClick={() => void rotateSecret(subscription)}
                  >
                    Rotate secret
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-bad hover:bg-bad-soft hover:text-bad"
                    onClick={() => setDeleteTarget(subscription)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
              {subscription.disabledReason ? (
                <p className="mt-2 text-xs text-bad">{subscription.disabledReason}</p>
              ) : null}
              <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Subscribed events">
                {subscription.eventNames.map((name) => {
                  const isGone = !eventLabels.has(name)
                  return (
                    <li key={name}>
                      <Badge tone={isGone ? "warning" : "outline"} className="normal-case">
                        {name}
                        {isGone ? " (not available)" : ""}
                      </Badge>
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )

  const deliveriesPanel = (
    <Card aria-label="Webhook deliveries">
      <CardHeader
        title="Deliveries"
        subtitle="Every attempt is logged with its status code and duration."
      />
      {loading ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-[68px] w-full rounded-[16px]" />
          ))}
        </div>
      ) : deliveries.length === 0 ? (
        <EmptyState
          title="No deliveries yet"
          description="Deliveries appear here as soon as a subscribed event happens. Every attempt is logged with its status code and duration."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {deliveries.map((delivery) => {
            const subscription = subscriptionsById.get(delivery.subscriptionId)
            const open = expanded === delivery.id
            return (
              <li key={delivery.id} className="rounded-[16px] bg-surface-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={deliveryStatusTone(delivery.status)}>
                        {deliveryStatusLabel(delivery.status)}
                      </Badge>
                      <span className="font-mono text-[13px] font-semibold text-ink-primary">
                        {delivery.eventName}
                      </span>
                      <span className="text-xs text-ink-muted">
                        {subscription?.name ?? delivery.subscriptionId}
                      </span>
                    </div>
                    <p className="text-xs text-ink-muted">
                      <span className="tabular-nums">
                        {delivery.attemptCount} of {delivery.maxAttempts}
                      </span>{" "}
                      attempts · {formatWhen(delivery.createdAt)}
                      {delivery.replayOfId ? " · replay" : ""}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? null : delivery.id)}
                    >
                      {open ? "Hide attempts" : "Attempts"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!canReplay(delivery) || busyId === delivery.id}
                      title={
                        canReplay(delivery)
                          ? "Send this payload again as a new delivery"
                          : "Still retrying — replay is available once it settles"
                      }
                      onClick={() => void replay(delivery)}
                    >
                      Replay
                    </Button>
                  </div>
                </div>
                {delivery.deadLetterReason ? (
                  <p className="mt-2 text-xs text-bad">{delivery.deadLetterReason}</p>
                ) : null}
                {open ? (
                  <ol className="mt-3 flex flex-col gap-1.5 border-t border-border pt-3">
                    {(delivery.attempts ?? []).map((attempt) => (
                      <li key={attempt.attempt} className="text-xs text-ink-muted">
                        <span className="font-semibold tabular-nums text-ink-primary">
                          {describeAttempt(attempt)}
                        </span>
                        {attempt.responseSnippet ? ` — ${attempt.responseSnippet}` : ""}
                        {attempt.error && !attempt.responseSnippet ? ` — ${attempt.error}` : ""}
                      </li>
                    ))}
                    {(delivery.attempts ?? []).length === 0 ? (
                      <li className="text-xs text-ink-muted">No attempts recorded yet.</li>
                    ) : null}
                  </ol>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )

  const keysPanel = (
    <Card aria-label="API keys">
      <CardHeader
        title="API keys"
        subtitle="Each key acts as this workspace at the role you chose — never more."
      />
      {loading ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-11 w-full rounded-[14px]" />
          {[0, 1].map((key) => (
            <Skeleton key={key} className="h-[52px] w-full rounded-ctl" />
          ))}
        </div>
      ) : keys.length === 0 ? (
        <EmptyState
          title="No API keys yet"
          description="An API key authenticates a script or service as this workspace, at a role you choose. It can never do more than that role allows."
          action={
            <Button type="button" onClick={openNewKey}>
              Create a key
            </Button>
          }
        />
      ) : (
        <InsetTable caption="API keys">
          <InsetHead>
            <Th>Name</Th>
            <Th>Key</Th>
            <Th>Role</Th>
            <Th>Works for</Th>
            <Th>Last used</Th>
            <Th align="right">Actions</Th>
          </InsetHead>
          <tbody>
            {keys.map((key) => (
              <Tr key={key.id}>
                <Td className="font-semibold text-ink-primary">
                  {/* A long name wraps, or it pushes "Revoke" out of view. */}
                  <div className="max-w-[20ch] break-words">{key.name}</div>
                </Td>
                <Td>
                  <code className="rounded-ctl bg-surface-2 px-2 py-1 font-mono text-xs text-ink-secondary">
                    {key.keyPrefix}_…{key.lastFour}
                  </code>
                </Td>
                <Td>
                  <ApiKeyState apiKey={key} />
                </Td>
                <Td className="text-ink-secondary">{keyUseLabel(key)}</Td>
                <Td className="tabular-nums text-ink-secondary">{formatWhen(key.lastUsedAt)}</Td>
                <Td align="right">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-bad hover:bg-bad-soft hover:text-bad"
                    disabled={Boolean(key.revokedAt)}
                    onClick={() => setRevokeTarget(key)}
                  >
                    Revoke
                  </Button>
                </Td>
              </Tr>
            ))}
          </tbody>
        </InsetTable>
      )}
    </Card>
  )

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4">
      <div className="flex flex-col gap-3">
        {header}
        {notice !== null ? <Notice tone="success">{notice}</Notice> : null}
        {error !== null ? (
          <Card>
            <ErrorState message={error} onRetry={() => void load()} />
          </Card>
        ) : null}
      </div>

      <Tabs
        ariaLabel="API and webhooks"
        value={tab}
        onValueChange={(next) => setTab(next as TabValue)}
        items={[
          {
            value: "subscriptions",
            label: `Subscriptions (${subscriptions.length})`,
            content: subscriptionsPanel,
          },
          {
            value: "deliveries",
            label: `Deliveries (${deliveries.length})`,
            content: deliveriesPanel,
          },
          { value: "keys", label: `API keys (${keys.length})`, content: keysPanel },
          {
            value: "assistants",
            label: "AI assistants",
            content: (
              <ConnectAssistant
                created={assistantKey}
                onCreated={(created) => {
                  setAssistantKey(created)
                  if (created) setKeys((current) => [created.apiKey, ...current])
                }}
              />
            ),
          },
        ]}
      />

      {/* The once-only reveal. There is no way back to this value. */}
      <Dialog
        open={reveal !== null}
        onOpenChange={(open) => {
          if (!open) setReveal(null)
        }}
        title={reveal?.title ?? ""}
        description={reveal?.note ?? ""}
      >
        {reveal ? (
          <div className="flex flex-col gap-3">
            <CodeBlock className="whitespace-pre-wrap break-all">{reveal.value}</CodeBlock>
            <div className="flex justify-end">
              <Button type="button" onClick={() => setReveal(null)}>
                I have copied it
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={subscriptionDraft !== null}
        onOpenChange={(open) => {
          if (!open) setSubscriptionDraft(null)
        }}
        title="New webhook subscription"
        description="The target must be a public HTTPS URL. Private and loopback addresses are refused, both now and again before every delivery."
      >
        {subscriptionDraft ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void submitSubscription()
            }}
          >
            <Field label="Name" htmlFor="hook-name" error={hookErrors.name} required>
              <TextField
                id="hook-name"
                value={subscriptionDraft.name}
                required
                maxLength={255}
                onChange={(event) =>
                  setSubscriptionDraft({ ...subscriptionDraft, name: event.currentTarget.value })
                }
              />
            </Field>
            <Field
              label="Target URL"
              htmlFor="hook-url"
              hint="HTTPS only. We POST a JSON event envelope signed with HMAC-SHA256."
              error={hookErrors.targetUrl}
              required
            >
              <TextField
                id="hook-url"
                type="url"
                inputMode="url"
                placeholder="https://example.com/webhooks/unsealed-crm"
                value={subscriptionDraft.targetUrl}
                required
                onChange={(event) =>
                  setSubscriptionDraft({
                    ...subscriptionDraft,
                    targetUrl: event.currentTarget.value,
                  })
                }
              />
            </Field>
            <Field label="Notes" htmlFor="hook-notes">
              <TextArea
                id="hook-notes"
                rows={2}
                value={subscriptionDraft.description}
                onChange={(event) =>
                  setSubscriptionDraft({
                    ...subscriptionDraft,
                    description: event.currentTarget.value,
                  })
                }
              />
            </Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-[13px] font-semibold text-ink-primary">
                Events ({subscriptionDraft.eventNames.length} selected)
              </legend>
              <div className="max-h-56 overflow-y-auto rounded-[16px] bg-surface-2 p-3">
                {eventGroups.map((group) => (
                  <div key={group.domain} className="mb-3 last:mb-0">
                    <p className="mb-1 text-[12px] font-semibold capitalize text-ink-muted">
                      {group.domain}
                    </p>
                    {group.names.map((name) => (
                      <label
                        key={name}
                        className="flex items-center gap-2 py-1 text-[13px] text-ink-primary"
                      >
                        <Checkbox
                          checked={subscriptionDraft.eventNames.includes(name)}
                          onChange={() =>
                            setSubscriptionDraft({
                              ...subscriptionDraft,
                              eventNames: toggleEventName(subscriptionDraft.eventNames, name),
                            })
                          }
                        />
                        <span className="font-mono">{name}</span>
                        <span className="text-ink-muted">{eventLabels.get(name)}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </fieldset>
            {formError !== null ? <Notice tone="error">{formError}</Notice> : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={submitting}
                onClick={() => setSubscriptionDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Creating…" : "Create"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      <Dialog
        open={keyDraft !== null}
        onOpenChange={(open) => {
          if (!open) setKeyDraft(null)
        }}
        title="New API key"
        description="The key is shown once. Only its hash is stored, so it cannot be recovered — only revoked and replaced."
      >
        {keyDraft ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void submitKey()
            }}
          >
            <Field label="Name" htmlFor="key-name" hint="Where will it be used?" required>
              <TextField
                id="key-name"
                value={keyDraft.name}
                required
                maxLength={255}
                onChange={(event) => setKeyDraft({ ...keyDraft, name: event.currentTarget.value })}
              />
            </Field>
            <Field
              label="Role"
              htmlFor="key-role"
              hint="The key can never do more than this role allows, and never more than you can do yourself."
              required
            >
              <Select
                id="key-role"
                value={keyDraft.role}
                options={[
                  { value: "viewer", label: "Viewer — read only" },
                  { value: "member", label: "Member — read and write" },
                  { value: "admin", label: "Admin — full workspace access" },
                ]}
                onChange={(event) => setKeyDraft({ ...keyDraft, role: event.currentTarget.value })}
              />
            </Field>
            {formError !== null ? <Notice tone="error">{formError}</Notice> : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={submitting}
                onClick={() => setKeyDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Creating…" : "Create key"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={`Delete ${deleteTarget?.name ?? ""}?`}
        description="Deliveries stop immediately and the signing secret is gone for good. The delivery history is kept."
        confirmLabel="Delete"
        danger
        loading={submitting}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null)
        }}
        title={`Revoke ${revokeTarget?.name ?? ""}?`}
        description="Any script or assistant still using this key stops working straight away. This cannot be undone — issue a new key instead."
        confirmLabel="Revoke"
        danger
        loading={submitting}
        onConfirm={() => void confirmRevoke()}
      />
    </div>
  )
}
