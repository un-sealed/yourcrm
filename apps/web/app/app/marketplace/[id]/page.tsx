"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams } from "next/navigation"
import { Badge, Button, ConfirmDialog, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  PAGE_ICONS,
  PropertyList,
} from "@/components/page"
import { AppIconTile, Notice } from "../../settings/admin-kit"
import {
  formatScope,
  parseScopeString,
  statusLabel,
  statusTone,
  type AppInstallationListResponse,
  type AppScope,
  type InstallationDetail,
  type InstallResult,
  type MarketplaceApp,
} from "../types"

/**
 * App detail (spec 49-marketplace-sdk, P0).
 *
 * Scope consent lives here, plainly, before an install ever happens: the
 * requested scopes render as a list on the page itself (not hidden behind a
 * tooltip or a collapsed section), and installing is a two-step action — the
 * confirm dialog restates exactly what is about to be granted. This is the
 * only place in the app that calls install; the catalogue list only links
 * here.
 */

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export default function MarketplaceAppDetailPage() {
  const params = useParams<{ id: string }>()
  const id = params.id
  // Installing and uninstalling apps is workspace administration.
  const canAdminister = useWorkspaceAccess().can("admin")

  const [app, setApp] = useState<MarketplaceApp | null>(null)
  const [installationId, setInstallationId] = useState<string | null>(null)
  const [detail, setDetail] = useState<InstallationDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmInstall, setConfirmInstall] = useState(false)
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [appData, installations] = await Promise.all([
        apiFetch<MarketplaceApp>(`/api/v1/marketplace/apps/${id}`),
        apiFetchRaw<AppInstallationListResponse>("/api/v1/marketplace/installations?limit=100"),
      ])
      setApp(appData)
      const active = installations.data.find(
        (installation) => installation.appId === appData.id && installation.status === "active",
      )
      if (active) {
        setInstallationId(active.id)
        const installationDetail = await apiFetch<InstallationDetail>(
          `/api/v1/marketplace/installations/${active.id}`,
        )
        setDetail(installationDetail)
      } else {
        setInstallationId(null)
        setDetail(null)
      }
    } catch (err) {
      setError(messageOf(err, "Could not load this app."))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const submitInstall = async () => {
    setSubmitting(true)
    setError(null)
    try {
      const result = await apiFetch<InstallResult>(`/api/v1/marketplace/apps/${id}/install`, {
        method: "POST",
      })
      setConfirmInstall(false)
      setNotice(
        result.deniedScopes.length > 0
          ? `Installed with ${result.grantedScopes.length} of ${
              result.grantedScopes.length + result.deniedScopes.length
            } requested scopes — your role could not grant the rest.`
          : `Installed. All ${result.grantedScopes.length} requested scopes were granted.`,
      )
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not install this app."))
    } finally {
      setSubmitting(false)
    }
  }

  const submitUninstall = async () => {
    if (!installationId) return
    setSubmitting(true)
    setError(null)
    try {
      await apiFetch<{ uninstalled: boolean }>(
        `/api/v1/marketplace/installations/${installationId}`,
        { method: "DELETE" },
      )
      setConfirmUninstall(false)
      setNotice("Uninstalled. Every granted scope was revoked.")
      await load()
    } catch (err) {
      setError(messageOf(err, "Could not uninstall this app."))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading app"
      >
        <Skeleton className="h-8 w-36 rounded-pill" />
        <Skeleton className="h-[188px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[320px] rounded-card" />
          <Skeleton className="h-[240px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null && app === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/marketplace" label="Marketplace" className="mb-4" />
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  if (app === null) return null

  const requestedScopes: AppScope[] = app.manifest.scopes.map(parseScopeString)
  const grantedKeys = new Set((detail?.grants ?? []).map((g) => `${g.object}:${g.action}`))
  const isInstalled = installationId !== null

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketplace" label="Marketplace" className="mb-4" />

      <Card className="mb-4">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <AppIconTile name={app.name} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-primary md:text-[32px]">
                {app.name}
              </h1>
              <Badge tone={isInstalled ? "success" : statusTone(app.status)}>
                {isInstalled ? "Installed" : statusLabel(app.status)}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-ink-muted">
              {app.publisher} · v{app.version}
            </p>
            {app.description ? (
              <p className="mt-3 max-w-2xl text-[15px] text-ink-secondary">{app.description}</p>
            ) : null}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {isInstalled || !canAdminister ? null : (
            <Button type="button" onClick={() => setConfirmInstall(true)}>
              Install
            </Button>
          )}
          {app.manifest.docsUrl ? (
            <a
              href={app.manifest.docsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-pill border border-border bg-surface-1 px-4 text-sm font-semibold text-ink-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
            >
              Documentation
              <Icon className="h-3.5 w-3.5">{PAGE_ICONS.arrowUpRight}</Icon>
            </a>
          ) : null}
          {isInstalled && canAdminister ? (
            <>
              <span className="ml-auto" />
              <Button
                type="button"
                variant="ghost"
                className="text-bad hover:bg-bad-soft hover:text-bad"
                onClick={() => setConfirmUninstall(true)}
              >
                Uninstall
              </Button>
            </>
          ) : null}
        </div>
      </Card>

      {notice !== null || error !== null ? (
        <div className="mb-4 flex flex-col gap-3">
          {notice !== null ? <Notice tone="success">{notice}</Notice> : null}
          {error !== null ? (
            <Card>
              <ErrorState message={error} onRetry={() => void load()} />
            </Card>
          ) : null}
        </div>
      ) : null}

      <DetailGrid
        main={
          <Card aria-labelledby="app-scopes-heading">
            <CardHeader
              id="app-scopes-heading"
              title={isInstalled ? "Granted access" : "This app is requesting access to"}
              subtitle={
                isInstalled
                  ? "Exactly what this installation may do. Uninstalling revokes all of it."
                  : "Review this list before installing. You will never grant more than your own role permits, even if the app asks for more."
              }
            />
            <ul className="flex flex-col gap-2">
              {requestedScopes.map((scope) => {
                const key = formatScope(scope)
                const granted = !isInstalled || grantedKeys.has(`${scope.object}:${scope.action}`)
                return (
                  <li
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-surface-2 px-4 py-3 text-sm"
                  >
                    <span className="text-ink-primary">
                      <span className="font-mono text-xs font-semibold">{scope.object}</span>
                      <span className="text-ink-muted"> · </span>
                      <span className="font-mono text-xs">{scope.action}</span>
                    </span>
                    {isInstalled ? (
                      <Badge tone={granted ? "success" : "secondary"}>
                        {granted ? "Granted" : "Not granted (exceeded your role)"}
                      </Badge>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </Card>
        }
        side={
          <>
            <Card>
              <CardHeader title="About" />
              <PropertyList
                items={[
                  { label: "Publisher", value: app.publisher },
                  { label: "Version", value: `v${app.version}` },
                  {
                    label: "Status",
                    value: isInstalled ? "Installed" : statusLabel(app.status),
                  },
                  {
                    label: "Scopes requested",
                    value: <span className="tabular-nums">{app.manifest.scopes.length}</span>,
                  },
                ]}
              />
            </Card>

            {app.manifest.webhooks.length > 0 ? (
              <Card>
                <CardHeader
                  title="Declared webhooks"
                  subtitle={
                    <>
                      Events this app wants to know about. Not yet delivered in this release — see{" "}
                      <code>MARKETPLACE.md</code>.
                    </>
                  }
                />
                <ul className="flex flex-wrap gap-1.5">
                  {app.manifest.webhooks.map((hook) => (
                    <li key={hook.event}>
                      <Badge tone="outline" className="normal-case">
                        {hook.event}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}

            {app.manifest.uiExtensionPoints.length > 0 ? (
              <Card>
                <CardHeader
                  title="Declared UI extension points"
                  subtitle="Where this app wants a presence in the interface. Not yet mounted in this release."
                />
                <ul className="flex flex-wrap gap-1.5">
                  {app.manifest.uiExtensionPoints.map((point) => (
                    <li key={point.location}>
                      <Badge tone="outline">{point.label}</Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </>
        }
      />

      <ConfirmDialog
        open={confirmInstall}
        onOpenChange={setConfirmInstall}
        title={`Install ${app.name}?`}
        description={`This grants ${app.name} the scopes listed above — capped by your own permissions. You can uninstall at any time to revoke everything.`}
        confirmLabel="Grant access & install"
        loading={submitting}
        onConfirm={() => void submitInstall()}
      />

      <ConfirmDialog
        open={confirmUninstall}
        onOpenChange={setConfirmUninstall}
        title={`Uninstall ${app.name}?`}
        description="Every scope this app was granted is revoked immediately. No access survives an uninstall."
        confirmLabel="Uninstall"
        danger
        loading={submitting}
        onConfirm={() => void submitUninstall()}
      />
    </div>
  )
}
