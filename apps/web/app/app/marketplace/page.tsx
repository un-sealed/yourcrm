"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import { Card, CardHeader, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import { AppIconTile, Notice } from "../settings/admin-kit"
import {
  installationsForApp,
  statusLabel,
  statusTone,
  type AppInstallation,
  type AppInstallationListResponse,
  type MarketplaceApp,
  type MarketplaceAppListResponse,
} from "./types"

/**
 * Marketplace catalogue (spec 49-marketplace-sdk, P0).
 *
 * Browsing is open to every workspace member (`read`); install/uninstall are
 * admin-only in the API, so their buttons only render for admins (the API
 * still enforces it — UI hiding is not a security boundary). Scope consent lives on the detail page
 * (`./[id]/page.tsx`): this page never installs directly, only links there,
 * so a user always sees exactly what they are granting before it happens.
 */

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export default function MarketplacePage() {
  // Installing and uninstalling apps is workspace administration.
  const canAdminister = useWorkspaceAccess().can("admin")
  const [apps, setApps] = useState<MarketplaceApp[]>([])
  const [installations, setInstallations] = useState<AppInstallation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [uninstallTarget, setUninstallTarget] = useState<AppInstallation | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [catalogue, installed] = await Promise.all([
        apiFetchRaw<MarketplaceAppListResponse>("/api/v1/marketplace/apps?limit=100"),
        apiFetchRaw<AppInstallationListResponse>("/api/v1/marketplace/installations?limit=100"),
      ])
      setApps(catalogue.data)
      setInstallations(installed.data)
    } catch (err) {
      setError(messageOf(err, "Could not load the marketplace."))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const appById = useMemo(() => new Map(apps.map((app) => [app.id, app])), [apps])
  const activeInstallations = useMemo(
    () => installations.filter((installation) => installation.status === "active"),
    [installations],
  )

  const confirmUninstall = async () => {
    if (!uninstallTarget) return
    setSubmitting(true)
    try {
      await apiFetch<{ uninstalled: boolean }>(
        `/api/v1/marketplace/installations/${uninstallTarget.id}`,
        { method: "DELETE" },
      )
      const app = appById.get(uninstallTarget.appId)
      setNotice(`${app?.name ?? "App"} uninstalled. Every granted scope was revoked.`)
      setUninstallTarget(null)
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not uninstall this app."))
    } finally {
      setSubmitting(false)
    }
  }

  const header = (
    <PageHeader
      eyebrow="Settings"
      title="Marketplace"
      count={loading ? null : apps.length}
      description="Apps extend Unsealed CRM through declared, scoped access to your data — never more than what you approve. Open an app to see exactly what it asks for before installing."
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

  if (error !== null && !loading && apps.length === 0) {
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

      <Card aria-labelledby="marketplace-installed">
        <CardHeader
          id="marketplace-installed"
          title="Installed"
          subtitle="Apps with access to this workspace right now."
          action={
            loading ? null : (
              <span className="rounded-pill bg-volt px-3 py-1 text-[12px] font-bold tabular-nums text-volt-ink">
                {activeInstallations.length} active
              </span>
            )
          }
        />
        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
            {[0, 1].map((key) => (
              <Skeleton key={key} className="h-[76px] w-full rounded-[16px]" />
            ))}
          </div>
        ) : activeInstallations.length === 0 ? (
          <p className="rounded-[16px] bg-surface-2 px-4 py-5 text-center text-sm text-ink-muted">
            No apps installed yet.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {activeInstallations.map((installation) => {
              const app = appById.get(installation.appId)
              const name = app?.name ?? installation.appId
              return (
                <article
                  key={installation.id}
                  className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3"
                >
                  <AppIconTile name={name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-ink-primary">{name}</h3>
                      <Badge tone={statusTone(installation.status)}>
                        {statusLabel(installation.status)}
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-ink-muted">
                      <span>v{installation.appVersion}</span>
                      <span aria-hidden="true">·</span>
                      <Link
                        href={`/app/marketplace/${installation.appId}`}
                        className="font-semibold text-ink-secondary hover:text-ink-primary hover:underline"
                      >
                        View details
                      </Link>
                    </div>
                  </div>
                  {canAdminister ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-bad hover:bg-bad-soft hover:text-bad"
                      onClick={() => setUninstallTarget(installation)}
                    >
                      Uninstall
                    </Button>
                  ) : null}
                </article>
              )
            })}
          </div>
        )}
      </Card>

      <section aria-labelledby="marketplace-catalogue" className="flex flex-col gap-3">
        <h2
          id="marketplace-catalogue"
          className="px-1 pt-2 text-[13px] font-semibold text-ink-muted"
        >
          Catalogue
        </h2>
        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((key) => (
              <Skeleton key={key} className="h-[208px] w-full rounded-card" />
            ))}
          </div>
        ) : apps.length === 0 ? (
          <Card>
            <EmptyState
              title="No apps published yet"
              description="Publish an app manifest to this workspace's catalogue and it appears here automatically."
            />
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {apps.map((app) => {
              const installedCount = installationsForApp(installations, app.id).length
              return (
                <article
                  key={app.id}
                  className="flex flex-col gap-4 rounded-card bg-surface-1 p-5 shadow-card"
                >
                  <div className="flex items-start gap-3.5">
                    <AppIconTile name={app.name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-ink-primary">{app.name}</h3>
                        {installedCount > 0 ? (
                          <Badge tone="success">Installed</Badge>
                        ) : (
                          <Badge tone="secondary">Available</Badge>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {app.publisher} · v{app.version}
                      </p>
                    </div>
                  </div>
                  {app.description ? (
                    <p className="line-clamp-2 text-[13px] text-ink-secondary">{app.description}</p>
                  ) : null}
                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-4">
                    <span className="text-xs text-ink-muted">
                      Requests{" "}
                      <span className="font-semibold tabular-nums text-ink-primary">
                        {app.manifest.scopes.length}
                      </span>{" "}
                      {app.manifest.scopes.length === 1 ? "scope" : "scopes"}
                    </span>
                    <Link
                      href={`/app/marketplace/${app.id}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-brand px-3.5 text-[13px] font-semibold text-surface-1 transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1"
                    >
                      View & install
                      <Icon className="h-3.5 w-3.5">{PAGE_ICONS.arrowRight}</Icon>
                    </Link>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={uninstallTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUninstallTarget(null)
        }}
        title={`Uninstall ${appById.get(uninstallTarget?.appId ?? "")?.name ?? "this app"}?`}
        description="Every scope this app was granted is revoked immediately. No access survives an uninstall."
        confirmLabel="Uninstall"
        danger
        loading={submitting}
        onConfirm={() => void confirmUninstall()}
      />
    </div>
  )
}
