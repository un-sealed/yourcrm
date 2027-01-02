"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  TextArea,
  TextField,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  PAGE_ICONS,
  PageHeader,
  PropertyList,
} from "@/components/page"
import { clampCell, pointToCell } from "../_components/grid-math"
import { WidgetBody } from "../_components/widget-tile"
import {
  GRID_COLUMNS,
  WIDGET_TYPE_OPTIONS,
  type DashboardDetail,
  type DashboardWidget,
  type WidgetType,
} from "../types"

const ROW_HEIGHT_PX = 96

/** Small circular nudge control on a widget tile (keyboard alternative to drag). */
const NUDGE_CLASS =
  "flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-[12px] text-ink-secondary transition-colors hover:bg-brand hover:text-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"

type WidgetFormState = {
  mode: "add" | "edit"
  widgetId: string | null
  type: WidgetType
  title: string
  reportId: string
  width: number
  height: number
  configText: string
}

function emptyWidgetForm(): WidgetFormState {
  return {
    mode: "add",
    widgetId: null,
    type: "metric",
    title: "",
    reportId: "",
    width: 4,
    height: 2,
    configText: "",
  }
}

function widgetToForm(widget: DashboardWidget): WidgetFormState {
  return {
    mode: "edit",
    widgetId: widget.id,
    type: widget.type,
    title: widget.title,
    reportId: widget.reportId ?? "",
    width: widget.width,
    height: widget.height,
    configText: widget.config ? JSON.stringify(widget.config, null, 2) : "",
  }
}

/**
 * Dashboard detail — a workspace page: header with the primary "Add widget"
 * action, the widget grid (white tiles on the canvas) in the main column,
 * and the details form + facts in the side column.
 */
export default function DashboardDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const access = useWorkspaceAccess()
  // Widget add/edit/remove/reposition and detail edits are all "update".
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")
  const id = params.id

  const [dashboard, setDashboard] = useState<DashboardDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const [widgetForm, setWidgetForm] = useState<WidgetFormState | null>(null)
  // Read the input value in the handler, never inside the updater: React
  // clears `event.currentTarget` before a deferred updater runs.
  const patchWidgetForm = (patch: Partial<WidgetFormState>) =>
    setWidgetForm((f) => (f ? { ...f, ...patch } : f))
  const [widgetFormError, setWidgetFormError] = useState<string | null>(null)
  const [widgetSubmitting, setWidgetSubmitting] = useState(false)
  const [confirmRemoveWidget, setConfirmRemoveWidget] = useState<string | null>(null)

  const [dragId, setDragId] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<DashboardDetail>(`/api/v1/dashboards/${id}`)
      setDashboard(data)
      setName(data.name)
      setDescription(data.description ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this dashboard.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const saveDetails = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<DashboardDetail>(`/api/v1/dashboards/${id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          description: description.trim() === "" ? null : description.trim(),
        },
      })
      setDashboard((prev) => (prev ? { ...prev, ...updated } : prev))
      toast({ title: "Dashboard updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const removeDashboard = async () => {
    try {
      await apiFetch(`/api/v1/dashboards/${id}`, { method: "DELETE" })
      toast({ title: "Dashboard deleted", description: "It can be restored from trash." })
      router.push("/app/dashboards")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const submitWidgetForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!widgetForm) return
    if (widgetForm.title.trim() === "") {
      setWidgetFormError("Title is required.")
      return
    }
    let config: Record<string, unknown> | null = null
    if (widgetForm.configText.trim() !== "") {
      try {
        config = JSON.parse(widgetForm.configText) as Record<string, unknown>
      } catch {
        setWidgetFormError("Config must be valid JSON (or left empty).")
        return
      }
    }
    setWidgetFormError(null)
    setWidgetSubmitting(true)
    const body = {
      type: widgetForm.type,
      title: widgetForm.title.trim(),
      width: widgetForm.width,
      height: widgetForm.height,
      reportId: widgetForm.reportId.trim() === "" ? null : widgetForm.reportId.trim(),
      config,
    }
    try {
      if (widgetForm.mode === "add") {
        const widget = await apiFetch<DashboardWidget>(`/api/v1/dashboards/${id}/widgets`, {
          method: "POST",
          body,
        })
        setDashboard((prev) => (prev ? { ...prev, widgets: [...prev.widgets, widget] } : prev))
        toast({ title: "Widget added" })
      } else if (widgetForm.widgetId) {
        const widget = await apiFetch<DashboardWidget>(
          `/api/v1/dashboards/${id}/widgets/${widgetForm.widgetId}`,
          { method: "PATCH", body },
        )
        setDashboard((prev) =>
          prev
            ? { ...prev, widgets: prev.widgets.map((w) => (w.id === widget.id ? widget : w)) }
            : prev,
        )
        toast({ title: "Widget updated" })
      }
      setWidgetForm(null)
    } catch (err) {
      setWidgetFormError(err instanceof ApiError ? err.message : "Could not save the widget.")
    } finally {
      setWidgetSubmitting(false)
    }
  }

  const removeWidget = async (widgetId: string) => {
    try {
      await apiFetch(`/api/v1/dashboards/${id}/widgets/${widgetId}`, { method: "DELETE" })
      setDashboard((prev) =>
        prev ? { ...prev, widgets: prev.widgets.filter((w) => w.id !== widgetId) } : prev,
      )
    } catch (err) {
      toast({
        title: "Could not remove widget",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setConfirmRemoveWidget(null)
    }
  }

  const persistPosition = async (widget: DashboardWidget, x: number, y: number) => {
    const cell = clampCell({ x, y }, widget.width, GRID_COLUMNS)
    if (cell.x === widget.positionX && cell.y === widget.positionY) return
    setDashboard((prev) =>
      prev
        ? {
            ...prev,
            widgets: prev.widgets.map((w) =>
              w.id === widget.id ? { ...w, positionX: cell.x, positionY: cell.y } : w,
            ),
          }
        : prev,
    )
    try {
      await apiFetch<DashboardWidget>(`/api/v1/dashboards/${id}/widgets/${widget.id}/reposition`, {
        method: "POST",
        body: { positionX: cell.x, positionY: cell.y },
      })
    } catch (err) {
      toast({
        title: "Reposition failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
      await load()
    }
  }

  const onDropWidget = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    const widget = dashboard?.widgets.find((w) => w.id === dragId)
    setDragId(null)
    if (!widget || !gridRef.current) return
    const rect = gridRef.current.getBoundingClientRect()
    const cell = pointToCell(e, rect, ROW_HEIGHT_PX, GRID_COLUMNS)
    void persistPosition(widget, cell.x, cell.y)
  }

  const nudgeWidget = (widget: DashboardWidget, dx: number, dy: number) => {
    void persistPosition(widget, widget.positionX + dx, widget.positionY + dy)
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading dashboard"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="grid grid-cols-12 gap-4">
            <Skeleton className="col-span-12 h-[208px] rounded-card sm:col-span-4" />
            <Skeleton className="col-span-12 h-[208px] rounded-card sm:col-span-8" />
            <Skeleton className="col-span-12 h-[208px] rounded-card" />
          </div>
          <Skeleton className="h-[280px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || dashboard === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/dashboards" label="Dashboards" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This dashboard does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const openAddWidget = () => {
    setWidgetFormError(null)
    setWidgetForm(emptyWidgetForm())
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        back={{ href: "/app/dashboards", label: "Dashboards" }}
        eyebrow="Dashboard"
        title={dashboard.name}
        description={dashboard.description ?? "No description"}
        actions={
          canUpdate || canDelete ? (
            <>
              {canUpdate ? (
                <Button type="button" size="lg" onClick={openAddWidget}>
                  <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
                  Add widget
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="text-bad hover:bg-bad-soft"
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      <DetailGrid
        main={
          <>
            {widgetForm && canUpdate ? (
              <Card aria-label={widgetForm.mode === "add" ? "Add widget" : "Edit widget"}>
                <form onSubmit={submitWidgetForm} className="flex flex-col gap-4">
                  <CardHeader
                    className="mb-1"
                    title={widgetForm.mode === "add" ? "Add widget" : "Edit widget"}
                    subtitle="Widgets snap to a 12-column grid; drag them to rearrange."
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Type" htmlFor="widget-type" required>
                      <Select
                        id="widget-type"
                        value={widgetForm.type}
                        onChange={(e) =>
                          patchWidgetForm({ type: e.currentTarget.value as WidgetType })
                        }
                        options={WIDGET_TYPE_OPTIONS}
                      />
                    </Field>
                    <Field label="Title" htmlFor="widget-title" required error={widgetFormError}>
                      <TextField
                        id="widget-title"
                        value={widgetForm.title}
                        onChange={(e) => patchWidgetForm({ title: e.currentTarget.value })}
                        placeholder="Open deals"
                        required
                      />
                    </Field>
                    <Field label="Width (1-12 columns)" htmlFor="widget-width">
                      <TextField
                        id="widget-width"
                        type="number"
                        min={1}
                        max={12}
                        value={widgetForm.width}
                        onChange={(e) =>
                          patchWidgetForm({ width: Number(e.currentTarget.value) || 1 })
                        }
                      />
                    </Field>
                    <Field label="Height (rows)" htmlFor="widget-height">
                      <TextField
                        id="widget-height"
                        type="number"
                        min={1}
                        max={12}
                        value={widgetForm.height}
                        onChange={(e) =>
                          patchWidgetForm({ height: Number(e.currentTarget.value) || 1 })
                        }
                      />
                    </Field>
                  </div>
                  <details className="rounded-[16px] bg-surface-2 px-4 py-3">
                    <summary className="cursor-pointer text-[13px] font-semibold text-ink-primary">
                      Advanced
                    </summary>
                    <div className="mt-3 flex flex-col gap-4 pb-1">
                      <Field
                        label="Report ID (optional)"
                        htmlFor="widget-report-id"
                        hint="Opaque id of a report from the Reports module. Not validated here."
                      >
                        <TextField
                          id="widget-report-id"
                          value={widgetForm.reportId}
                          onChange={(e) => patchWidgetForm({ reportId: e.currentTarget.value })}
                        />
                      </Field>
                      <Field
                        label="Config (JSON, optional)"
                        htmlFor="widget-config"
                        hint='Preview data, e.g. {"value": 42, "unit": "deals"} for metric, {"series": [{"label": "Mon", "value": 3}]} for bar/line.'
                      >
                        <TextArea
                          id="widget-config"
                          value={widgetForm.configText}
                          onChange={(e) => patchWidgetForm({ configText: e.currentTarget.value })}
                          rows={4}
                          className="font-mono text-[13px]"
                        />
                      </Field>
                    </div>
                  </details>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setWidgetForm(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={widgetSubmitting}>
                      {widgetSubmitting
                        ? "Saving…"
                        : widgetForm.mode === "add"
                          ? "Add widget"
                          : "Save widget"}
                    </Button>
                  </div>
                </form>
              </Card>
            ) : null}

            {dashboard.widgets.length === 0 ? (
              <Card>
                <EmptyState
                  title="No widgets yet"
                  description="Add a metric, table, bar or line widget to start visualizing this dashboard. Click “Add widget” above to place your first one — you can drag it anywhere on the grid afterwards."
                  action={
                    canUpdate ? (
                      <Button type="button" onClick={openAddWidget}>
                        <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
                        Add widget
                      </Button>
                    ) : undefined
                  }
                />
              </Card>
            ) : (
              <div
                ref={gridRef}
                className="grid grid-cols-12 gap-4"
                style={{ gridAutoRows: `${ROW_HEIGHT_PX}px` }}
                onDragOver={canUpdate ? (e) => e.preventDefault() : undefined}
                onDrop={canUpdate ? onDropWidget : undefined}
                role="list"
                aria-label="Dashboard widgets"
              >
                {dashboard.widgets.map((widget) => (
                  <div
                    key={widget.id}
                    role="listitem"
                    draggable={canUpdate}
                    onDragStart={canUpdate ? () => setDragId(widget.id) : undefined}
                    onDragEnd={canUpdate ? () => setDragId(null) : undefined}
                    style={{
                      gridColumn: `${widget.positionX + 1} / span ${widget.width}`,
                      gridRow: `${widget.positionY + 1} / span ${widget.height}`,
                    }}
                    className={
                      dragId === widget.id
                        ? "flex cursor-grabbing flex-col gap-3 overflow-hidden rounded-card bg-surface-1 p-4 opacity-60 shadow-pop ring-2 ring-border-strong"
                        : canUpdate
                          ? "flex cursor-grab flex-col gap-3 overflow-hidden rounded-card bg-surface-1 p-4 shadow-card"
                          : "flex flex-col gap-3 overflow-hidden rounded-card bg-surface-1 p-4 shadow-card"
                    }
                    aria-label={`${widget.title} (${widget.type} widget)`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <h3 className="truncate text-[14px] font-semibold text-ink-primary">
                          {widget.title}
                        </h3>
                        <Badge tone="secondary">{widget.type}</Badge>
                      </div>
                      {canUpdate ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2.5 text-[12px]"
                            onClick={() => {
                              setWidgetFormError(null)
                              setWidgetForm(widgetToForm(widget))
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2.5 text-[12px] text-bad hover:bg-bad-soft hover:text-bad"
                            onClick={() => setConfirmRemoveWidget(widget.id)}
                          >
                            Remove
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto">
                      <WidgetBody widget={widget} />
                    </div>
                    {canUpdate ? (
                      <div
                        className="flex items-center gap-1"
                        aria-label={`Move ${widget.title} (keyboard-accessible alternative to drag and drop)`}
                      >
                        <button
                          type="button"
                          className={NUDGE_CLASS}
                          aria-label="Move left"
                          onClick={() => nudgeWidget(widget, -1, 0)}
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          className={NUDGE_CLASS}
                          aria-label="Move right"
                          onClick={() => nudgeWidget(widget, 1, 0)}
                        >
                          →
                        </button>
                        <button
                          type="button"
                          className={NUDGE_CLASS}
                          aria-label="Move up"
                          onClick={() => nudgeWidget(widget, 0, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className={NUDGE_CLASS}
                          aria-label="Move down"
                          onClick={() => nudgeWidget(widget, 0, 1)}
                        >
                          ↓
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </>
        }
        side={
          <>
            {canUpdate ? (
              <Card aria-label="Edit dashboard">
                <CardHeader title="Details" subtitle="Name and describe this dashboard." />
                <form onSubmit={saveDetails} className="flex flex-col gap-4">
                  <Field label="Name" htmlFor="dashboard-name">
                    <TextField
                      id="dashboard-name"
                      value={name}
                      onChange={(e) => setName(e.currentTarget.value)}
                    />
                  </Field>
                  <Field label="Description" htmlFor="dashboard-description">
                    <TextField
                      id="dashboard-description"
                      value={description}
                      onChange={(e) => setDescription(e.currentTarget.value)}
                    />
                  </Field>
                  <div>
                    <Button type="submit" disabled={saving}>
                      {saving ? "Saving…" : "Save changes"}
                    </Button>
                  </div>
                </form>
              </Card>
            ) : null}
            <Card aria-labelledby="dashboard-about-title">
              <CardHeader id="dashboard-about-title" title="About" />
              <PropertyList
                items={[
                  {
                    label: "Widgets",
                    value: <span className="tabular-nums">{dashboard.widgets.length}</span>,
                  },
                  { label: "Created", value: new Date(dashboard.createdAt).toLocaleDateString() },
                  {
                    label: "Last updated",
                    value: new Date(dashboard.updatedAt).toLocaleDateString(),
                  },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${dashboard.name}?`}
        description="The dashboard moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void removeDashboard()}
      />

      <ConfirmDialog
        open={confirmRemoveWidget !== null}
        onOpenChange={(open) => !open && setConfirmRemoveWidget(null)}
        title="Remove this widget?"
        description="It is removed from the dashboard immediately."
        confirmLabel="Remove"
        danger
        onConfirm={() => confirmRemoveWidget && void removeWidget(confirmRemoveWidget)}
      />
    </div>
  )
}
