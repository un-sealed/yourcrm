"use client"

import { RequireWorkspaceAccess } from "@/components/access-gate"
import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { CHANNELS_QUERY_KEY } from "@/lib/use-channels"
import { Card, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import { AppIconTile, Notice } from "../settings/admin-kit"
import { ConnectionDialog, type ConnectionDraft } from "./connection-dialog"
import {
  capabilityLabel,
  connectionsForProvider,
  connectionSummary,
  groupProvidersByCategory,
  statusLabel,
  statusTone,
  type IntegrationConnection,
  type IntegrationConnectionListResponse,
  type IntegrationProviderSummary,
} from "./types"

/**
 * Integrations catalogue (spec 31-integrations, P0).
 *
 * Admin-only in the API (`requirePermission(..., "admin")`), so a member sees
 * the forbidden state rather than a hidden button — UI hiding is not a
 * security boundary.
 *
 * Credentials are WRITE-ONLY: the forms (`connection-dialog.tsx`) send secrets
 * up, and nothing can show one again. There is no "reveal" because there is no
 * endpoint behind one.
 */

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message
  return fallback
}

/** Owner/admin only — every endpoint behind this page requires `admin`. */
export default function IntegrationsPage() {
  return (
    <RequireWorkspaceAccess action="admin" title="Integrations" eyebrow="Settings">
      <IntegrationsContent />
    </RequireWorkspaceAccess>
  )
}

function IntegrationsContent() {
  const queryClient = useQueryClient()
  const [providers, setProviders] = useState<IntegrationProviderSummary[]>([])
  const [connections, setConnections] = useState<IntegrationConnection[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [draft, setDraft] = useState<ConnectionDraft | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const [disconnectTarget, setDisconnectTarget] = useState<IntegrationConnection | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [catalogue, installed] = await Promise.all([
        apiFetch<IntegrationProviderSummary[]>("/api/v1/integrations/providers"),
        apiFetchRaw<IntegrationConnectionListResponse>("/api/v1/integrations?limit=100"),
      ])
      setProviders(catalogue)
      setConnections(installed.data)
    } catch (err) {
      setError(messageOf(err, "Could not load integrations."))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const groups = useMemo(() => groupProvidersByCategory(providers), [providers])

  /** The list, and what the navigation and the channel pages know about it. */
  const reload = async () => {
    await Promise.all([load(), queryClient.invalidateQueries({ queryKey: CHANNELS_QUERY_KEY })])
  }

  const runHealthCheck = async (connection: IntegrationConnection) => {
    setBusyId(connection.id)
    setNotice(null)
    setError(null)
    try {
      const updated = await apiFetch<IntegrationConnection>(
        `/api/v1/integrations/${connection.id}/health`,
        { method: "POST" },
      )
      if (updated.status === "connected") setNotice(`${connection.displayName} works.`)
      await reload()
    } catch (err) {
      setError(messageOf(err, "Could not check this connection."))
    } finally {
      setBusyId(null)
    }
  }

  const confirmDisconnect = async () => {
    if (!disconnectTarget) return
    setDisconnecting(true)
    try {
      await apiFetch<IntegrationConnection>(`/api/v1/integrations/${disconnectTarget.id}`, {
        method: "DELETE",
      })
      setNotice(`${disconnectTarget.displayName} is disconnected, and its secrets are deleted.`)
      setDisconnectTarget(null)
      await reload()
    } catch (err) {
      setError(messageOf(err, "Could not disconnect."))
    } finally {
      setDisconnecting(false)
    }
  }

  const working = connections.filter((connection) => connection.status === "connected").length

  const header = (
    <PageHeader
      eyebrow="Settings"
      title="Integrations"
      count={!loading && working > 0 ? `${working} connected` : null}
      description="Connect this workspace to the tools you already use."
      actions={
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={() => void load()}
          disabled={loading}
        >
          Refresh
        </Button>
      }
    />
  )

  if (error !== null && !loading && providers.length === 0) {
    return (
      <div className="mx-auto max-w-[1440px]">
        {header}
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-6">
      <div className="flex flex-col gap-3">
        {header}
        {notice !== null ? <Notice tone="success">{notice}</Notice> : null}
        {error !== null ? (
          <Card>
            <ErrorState message={error} onRetry={() => void load()} />
          </Card>
        ) : null}
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <Skeleton key={key} className="h-[232px] w-full rounded-card" />
          ))}
        </div>
      ) : providers.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing to connect yet"
            description="New integrations appear here as soon as they are available."
          />
        </Card>
      ) : (
        groups.map((group) => (
          <section
            key={group.category}
            aria-labelledby={`integration-group-${group.category.replace(/[^a-z0-9]+/gi, "-")}`}
            className="flex flex-col gap-3"
          >
            <h2
              id={`integration-group-${group.category.replace(/[^a-z0-9]+/gi, "-")}`}
              className="px-1 text-[13px] font-semibold capitalize text-ink-muted"
            >
              {group.category}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {group.providers.map((provider) => {
                const installed = connectionsForProvider(connections, provider.id)
                const summary = connectionSummary(installed)
                return (
                  <article
                    key={provider.id}
                    className="flex flex-col gap-4 rounded-card bg-surface-1 p-5 shadow-card"
                  >
                    <div className="flex items-start gap-3.5">
                      <AppIconTile name={provider.displayName} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-[15px] font-semibold text-ink-primary">
                            {provider.displayName}
                          </h3>
                          <span className="flex flex-wrap gap-1.5">
                            {provider.simulated ? <Badge tone="warning">Simulated</Badge> : null}
                            <Badge tone={summary.tone}>{summary.label}</Badge>
                          </span>
                        </div>
                        {provider.description ? (
                          <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
                            {provider.description}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <ul className="flex flex-wrap gap-1.5" aria-label="Capabilities">
                      {provider.capabilities.map((capability) => (
                        <li key={capability}>
                          <Badge tone="outline">{capabilityLabel(capability)}</Badge>
                        </li>
                      ))}
                    </ul>

                    {installed.length > 0 ? (
                      <ul className="flex flex-col gap-2">
                        {installed.map((connection) => (
                          <li
                            key={connection.id}
                            className="flex flex-col gap-2.5 rounded-[16px] bg-surface-2 p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-ink-primary">
                                {connection.displayName}
                              </span>
                              <Badge tone={statusTone(connection.status)}>
                                {statusLabel(connection.status)}
                              </Badge>
                            </div>
                            {connection.lastError ? (
                              <p className="text-xs text-bad">{connection.lastError}</p>
                            ) : null}
                            {connection.status === "disconnected" ? (
                              <div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setDraft({ provider, connection: null, previous: connection })
                                  }
                                >
                                  Connect again
                                </Button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busyId === connection.id}
                                  onClick={() => void runHealthCheck(connection)}
                                >
                                  {busyId === connection.id ? "Checking…" : "Check"}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setDraft({ provider, connection })}
                                >
                                  Settings
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="text-bad hover:bg-bad-soft hover:text-bad"
                                  onClick={() => setDisconnectTarget(connection)}
                                >
                                  Disconnect
                                </Button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-4">
                      {provider.docsUrl ? (
                        <a
                          href={provider.docsUrl}
                          className="inline-flex items-center gap-1 text-[13px] font-semibold text-ink-secondary hover:text-ink-primary hover:underline"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Setup guide
                          <Icon className="h-3.5 w-3.5">{PAGE_ICONS.arrowUpRight}</Icon>
                        </a>
                      ) : (
                        <span />
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant={summary.tone === "success" ? "secondary" : "default"}
                        onClick={() => setDraft({ provider, connection: null })}
                      >
                        Connect
                      </Button>
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        ))
      )}

      {draft ? (
        <ConnectionDialog
          // A new draft is a new form, also when one follows the other.
          key={draft.connection?.id ?? draft.provider.id}
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={(name, detail) => {
            const next = detail && draft.provider.supportsWebhooks ? detail.connection : null
            setDraft(
              next
                ? {
                    provider: draft.provider,
                    connection: next,
                    message: `${name} is connected. One step is left if you also want to receive.`,
                  }
                : null,
            )
            setNotice(detail ? `${name} is connected.` : `${name} is saved.`)
            void reload()
          }}
          onFailed={() => void reload()}
        />
      ) : null}

      <ConfirmDialog
        open={disconnectTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDisconnectTarget(null)
        }}
        title={`Disconnect ${disconnectTarget?.displayName ?? ""}?`}
        description="Its secrets are deleted right away, and nothing more is sent or received through it. What was sent and received so far stays."
        confirmLabel="Disconnect"
        danger
        loading={disconnecting}
        onConfirm={() => void confirmDisconnect()}
      />
    </div>
  )
}
