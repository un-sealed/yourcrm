"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Badge,
  Button,
  Checkbox,
  Combobox,
  ConfirmDialog,
  Dialog,
  ErrorState,
  Field,
  Menu,
  MenuItem,
  Skeleton,
  TextField,
  Tooltip,
  cn,
} from "@unsealed-crm/ui"
import { useQueryClient } from "@tanstack/react-query"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { WAX_QUERY_KEY } from "@/lib/use-wax"
import { Card, CardHeader } from "@/components/page"
import { Notice } from "@/app/app/settings/admin-kit"
import {
  AI_PRESETS,
  hostOf,
  modelOptions,
  presetLabelFor,
  testStatusOf,
  type AiConnection,
  type AiConnectionsOverview,
  type AiModel,
  type AiPing,
} from "./ai-types"

/**
 * System admin → AI: which AI endpoint and model the assistant, agents and
 * call analysis use — for EVERY workspace on this installation. Saved
 * connections are OpenAI-compatible endpoints (Kira AI, OpenRouter,
 * DeepSeek, a local Ollama…); switching is one click and applies to the next
 * AI request — no restart, no env edit. With nothing active the server's
 * AI_* environment is used.
 *
 * System-admin only on the server; keys go in and only a masked hint comes
 * back. The admin layout already gates the page; the API re-checks.
 */

const API = "/api/v1/system/ai-connections"

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback
}

export function AiSettings() {
  const [overview, setOverview] = useState<AiConnectionsOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editing, setEditing] = useState<AiConnection | "new" | null>(null)
  const [deleting, setDeleting] = useState<AiConnection | null>(null)

  const queryClient = useQueryClient()

  const load = useCallback(async () => {
    setError(null)
    // This runs after every change, and each of them can switch Wax on or off.
    void queryClient.invalidateQueries({ queryKey: WAX_QUERY_KEY })
    try {
      setOverview(await apiFetch<AiConnectionsOverview>(API))
    } catch (err) {
      setError(messageOf(err, "Could not load AI settings."))
    } finally {
      setLoading(false)
    }
  }, [queryClient])

  useEffect(() => {
    void load()
  }, [load])

  async function activate(connection: AiConnection | null) {
    setBusyId(connection?.id ?? "env")
    setNotice(null)
    try {
      await apiFetch(`${API}/activate`, {
        method: "POST",
        body: { connectionId: connection?.id ?? null },
      })
      setNotice({
        tone: "success",
        text: connection
          ? `Switched to ${connection.name} (${connection.model}). The next AI request uses it.`
          : "Switched back to the server default.",
      })
      await load()
    } catch (err) {
      setNotice({ tone: "error", text: messageOf(err, "Could not switch.") })
    } finally {
      setBusyId(null)
    }
  }

  async function test(connection: AiConnection) {
    setBusyId(`test:${connection.id}`)
    setNotice(null)
    try {
      const ping = await apiFetch<AiPing>(`${API}/test`, {
        method: "POST",
        body: { connectionId: connection.id },
      })
      setNotice({
        tone: "success",
        text: `${connection.name} answered in ${(ping.latencyMs / 1000).toFixed(1)}s with ${ping.model}.`,
      })
    } catch (err) {
      setNotice({ tone: "error", text: messageOf(err, "The test request failed.") })
    } finally {
      setBusyId(null)
      await load()
    }
  }

  async function remove(connection: AiConnection) {
    setBusyId(connection.id)
    try {
      await apiFetchRaw(`${API}/${connection.id}`, { method: "DELETE" })
      setNotice({ tone: "success", text: `Deleted ${connection.name}.` })
      await load()
    } catch (err) {
      setNotice({ tone: "error", text: messageOf(err, "Could not delete.") })
    } finally {
      setBusyId(null)
      setDeleting(null)
    }
  }

  if (loading) {
    return (
      <Card aria-busy="true" aria-label="Loading AI settings">
        <Skeleton className="mb-5 h-6 w-48" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[76px] w-full rounded-[18px]" />
          <Skeleton className="h-[76px] w-full rounded-[18px]" />
        </div>
      </Card>
    )
  }

  if (error !== null || overview === null) {
    return (
      <Card>
        <ErrorState message={error ?? "Could not load AI settings."} onRetry={() => void load()} />
      </Card>
    )
  }

  const env = overview.environment
  const envActive = overview.activeId === null

  return (
    <div className="flex flex-col gap-4">
      <Card aria-labelledby="ai-heading">
        <CardHeader
          id="ai-heading"
          title="Connections"
          subtitle="The model behind the assistant, AI agents and call analysis in every workspace. Switching applies to the next request — no restart."
          action={
            <Button variant="accent" onClick={() => setEditing("new")}>
              Add connection
            </Button>
          }
        />

        {notice !== null ? (
          <Notice tone={notice.tone} className="mb-4">
            {notice.text}
          </Notice>
        ) : null}

        <ul className="flex flex-col gap-2" aria-label="AI connections">
          {overview.connections.map((connection) => (
            <ConnectionRow
              key={connection.id}
              connection={connection}
              busy={busyId === connection.id}
              testing={busyId === `test:${connection.id}`}
              onUse={() => void activate(connection)}
              onTest={() => void test(connection)}
              onEdit={() => setEditing(connection)}
              onDelete={() => setDeleting(connection)}
            />
          ))}

          <li
            className={cn(
              "flex flex-wrap items-center gap-4 rounded-[18px] px-4 py-3.5",
              envActive ? "bg-volt-soft ring-1 ring-inset ring-volt" : "bg-surface-2",
            )}
          >
            <ActiveDisc active={envActive} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-ink-primary">
                Server default
                <span className="text-[12px] font-medium text-ink-muted">from .env</span>
                {envActive ? <Badge tone="success">In use</Badge> : null}
              </p>
              <p className="mt-0.5 truncate text-[12.5px] text-ink-secondary">
                {env.configured
                  ? `${env.model} · ${hostOf(env.baseUrl)}`
                  : "Not configured — AI is off when this is selected."}
              </p>
            </div>
            {!envActive ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === "env"}
                onClick={() => void activate(null)}
              >
                {busyId === "env" ? "Switching…" : "Use default"}
              </Button>
            ) : null}
          </li>
        </ul>

        {overview.connections.length === 0 ? (
          <p className="mt-4 text-[13px] text-ink-secondary">
            Add a connection to switch models from here — handy for trying a different free model
            each day.
          </p>
        ) : null}
      </Card>

      {editing !== null ? (
        <ConnectionDialog
          connection={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (message) => {
            setEditing(null)
            setNotice({ tone: "success", text: message })
            await load()
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={`Delete ${deleting?.name ?? "connection"}?`}
        description={
          deleting?.isActive
            ? "It is in use — the workspace falls back to the server default."
            : "The saved key is deleted with it."
        }
        confirmLabel="Delete"
        danger
        loading={deleting !== null && busyId === deleting.id}
        onConfirm={() => {
          if (deleting) void remove(deleting)
        }}
      />
    </div>
  )
}

function ActiveDisc({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
        active
          ? "bg-volt text-volt-ink"
          : "bg-surface-1 text-ink-muted ring-1 ring-inset ring-border",
      )}
    >
      {active ? (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-3.5 w-3.5"
        >
          <path d="m5 12 5 5 9-10" />
        </svg>
      ) : (
        <span className="h-2 w-2 rounded-full bg-border-strong" />
      )}
    </span>
  )
}

function ConnectionRow({
  connection,
  busy,
  testing,
  onUse,
  onTest,
  onEdit,
  onDelete,
}: {
  connection: AiConnection
  busy: boolean
  testing: boolean
  onUse: () => void
  onTest: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const status = testStatusOf(connection)
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-4 rounded-[18px] px-4 py-3.5",
        connection.isActive ? "bg-volt-soft ring-1 ring-inset ring-volt" : "bg-surface-2",
      )}
    >
      <ActiveDisc active={connection.isActive} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-ink-primary">
          {connection.name}
          {connection.isActive ? <Badge tone="success">In use</Badge> : null}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-secondary">
          <span className="rounded-pill bg-surface-1 px-2 py-0.5 font-semibold text-ink-primary shadow-card">
            {connection.model}
          </span>
          <span>{hostOf(connection.baseUrl)}</span>
          <span className="tabular-nums text-ink-muted">key {connection.keyHint}</span>
        </p>
        <p
          className={cn(
            "mt-1.5 truncate text-[12px] font-medium",
            status.tone === "good" && "text-good",
            status.tone === "bad" && "text-bad",
            status.tone === "muted" && "text-ink-muted",
          )}
          title={status.label}
        >
          {status.label}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {!connection.isActive ? (
          <Button size="sm" disabled={busy} onClick={onUse}>
            {busy ? "Switching…" : "Use this"}
          </Button>
        ) : null}
        <Tooltip content="Send one tiny request to check it works">
          <Button size="sm" variant="outline" disabled={testing} onClick={onTest}>
            {testing ? "Testing…" : "Test"}
          </Button>
        </Tooltip>
        <Menu
          label={`${connection.name} actions`}
          align="end"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              aria-label={`More actions for ${connection.name}`}
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-surface-1 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="currentColor">
                <circle cx="5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="19" cy="12" r="1.8" />
              </svg>
            </button>
          )}
        >
          <MenuItem onSelect={onEdit} description="Change the model, key or URL">
            Edit
          </MenuItem>
          <MenuItem tone="danger" onSelect={onDelete}>
            Delete
          </MenuItem>
        </Menu>
      </div>
    </li>
  )
}

function ConnectionDialog({
  connection,
  onClose,
  onSaved,
}: {
  connection: AiConnection | null
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const editing = connection !== null
  const [name, setName] = useState(connection?.name ?? "")
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? "")
  const [apiKey, setApiKey] = useState("")
  const [model, setModel] = useState<string | null>(connection?.model ?? null)
  const [models, setModels] = useState<AiModel[] | null>(null)
  const [freeOnly, setFreeOnly] = useState(false)
  const [loadingModels, setLoadingModels] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<{ tone: "error" | "success"; text: string } | null>(null)

  // The endpoint to probe: the typed key, or the saved one while editing.
  const keyChanged = apiKey.trim() !== ""
  const urlChanged = editing && baseUrl.trim().replace(/\/+$/, "") !== connection.baseUrl
  const probeBody = (withModel: boolean) => {
    const modelPart = withModel && model ? { model } : {}
    if (editing && !keyChanged && !urlChanged) return { connectionId: connection.id, ...modelPart }
    return { baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), ...modelPart }
  }
  const canProbe = editing ? (urlChanged ? keyChanged : true) : baseUrl.trim() !== "" && keyChanged

  async function loadModels() {
    setLoadingModels(true)
    setResult(null)
    try {
      const list = await apiFetch<AiModel[]>(`${API}/models`, {
        method: "POST",
        body: probeBody(false),
      })
      setModels(list)
      setFreeOnly(list.some((entry) => entry.free))
      if (list.length === 0)
        setResult({ tone: "error", text: "The endpoint returned no chat models." })
    } catch (err) {
      setResult({ tone: "error", text: messageOf(err, "Could not load models.") })
    } finally {
      setLoadingModels(false)
    }
  }

  // Editing: the endpoint is known, so list its models straight away.
  useEffect(() => {
    if (editing) void loadModels()
  }, [])

  async function runTest() {
    setTesting(true)
    setResult(null)
    try {
      const ping = await apiFetch<AiPing>(`${API}/test`, { method: "POST", body: probeBody(true) })
      setResult({
        tone: "success",
        text: `It works — ${ping.model} answered in ${(ping.latencyMs / 1000).toFixed(1)}s.`,
      })
    } catch (err) {
      setResult({ tone: "error", text: messageOf(err, "The test request failed.") })
    } finally {
      setTesting(false)
    }
  }

  async function save(activate: boolean) {
    if (!model) return
    setSaving(true)
    setResult(null)
    try {
      if (editing) {
        await apiFetch(`${API}/${connection.id}`, {
          method: "PATCH",
          body: {
            name: name.trim(),
            baseUrl: baseUrl.trim(),
            model,
            ...(keyChanged ? { apiKey: apiKey.trim() } : {}),
          },
        })
        await onSaved(`Saved ${name.trim()} — now on ${model}.`)
      } else {
        await apiFetch(API, {
          method: "POST",
          body: {
            name: name.trim() || presetLabelFor(baseUrl) || hostOf(baseUrl),
            baseUrl: baseUrl.trim(),
            apiKey: apiKey.trim(),
            model,
            activate,
          },
        })
        await onSaved(activate ? `Added and switched to ${model}.` : `Added ${model}.`)
      }
    } catch (err) {
      setResult({ tone: "error", text: messageOf(err, "Could not save.") })
    } finally {
      setSaving(false)
    }
  }

  const options = modelOptions(models ?? [], freeOnly)
  const hasFree = (models ?? []).some((entry) => entry.free)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={editing ? `Edit ${connection.name}` : "Add an AI connection"}
      description="Any OpenAI-compatible endpoint: Kira AI, OpenRouter, DeepSeek, OpenAI or a local Ollama."
      className="max-w-xl"
    >
      <form
        className="mt-5 flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save(!editing)
        }}
      >
        {!editing ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Presets">
            {AI_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setBaseUrl(preset.baseUrl)
                  setModels(null)
                  setModel(null)
                }}
                className={cn(
                  "h-8 rounded-pill px-3 text-[12.5px] font-semibold transition-colors",
                  hostOf(baseUrl) === hostOf(preset.baseUrl)
                    ? "bg-brand text-surface-1"
                    : "bg-surface-2 text-ink-secondary hover:bg-border hover:text-ink-primary",
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
        ) : null}

        <Field label="Base URL" htmlFor="ai-base-url" required hint="Usually ends in /v1.">
          <TextField
            id="ai-base-url"
            required
            value={baseUrl}
            placeholder="https://kiraai.vn/v1"
            onChange={(e) => {
              setBaseUrl(e.currentTarget.value)
              setModels(null)
            }}
          />
        </Field>

        <Field
          label="API key"
          htmlFor="ai-api-key"
          required={!editing}
          hint={
            editing
              ? `Leave blank to keep the saved key (${connection.keyHint}).`
              : "Stored encrypted."
          }
        >
          <TextField
            id="ai-api-key"
            type="password"
            autoComplete="off"
            required={!editing}
            value={apiKey}
            placeholder={editing ? "••••••••" : "sk-…"}
            onChange={(e) => {
              setApiKey(e.currentTarget.value)
              setModels(null)
            }}
          />
        </Field>

        <Field label="Model" htmlFor="ai-model" required>
          <div className="flex flex-col gap-2">
            {models !== null && models.length > 0 ? (
              <Combobox
                inputId="ai-model"
                label="Model"
                value={model}
                onValueChange={setModel}
                options={options}
                placeholder="Search models"
                emptyLabel="No model matches"
              />
            ) : (
              <TextField
                id="ai-model"
                value={model ?? ""}
                placeholder="Load the list, or type a model id"
                onChange={(e) => setModel(e.currentTarget.value || null)}
              />
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                variant="secondary"
                disabled={!canProbe || loadingModels}
                onClick={() => void loadModels()}
              >
                {loadingModels ? "Loading models…" : models === null ? "Load models" : "Reload"}
              </Button>
              {hasFree ? (
                <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                  <Checkbox
                    checked={freeOnly}
                    onChange={(e) => setFreeOnly(e.currentTarget.checked)}
                  />
                  Free models only
                </label>
              ) : null}
              {models !== null ? (
                <span className="text-[12px] text-ink-muted">
                  {models.length} models · {models.filter((entry) => entry.free).length} free
                </span>
              ) : null}
            </div>
          </div>
        </Field>

        <Field label="Name" htmlFor="ai-name" hint="Shown in the list. Defaults to the provider.">
          <TextField
            id="ai-name"
            value={name}
            placeholder={presetLabelFor(baseUrl) ?? "My AI"}
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </Field>

        {result !== null ? <Notice tone={result.tone}>{result.text}</Notice> : null}

        <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="outline"
            disabled={!canProbe || !model || testing}
            onClick={() => void runTest()}
          >
            {testing ? "Testing…" : "Test"}
          </Button>
          {!editing ? (
            <Button
              variant="secondary"
              disabled={!model || saving}
              onClick={() => void save(false)}
            >
              Save
            </Button>
          ) : null}
          <Button type="submit" disabled={!model || saving || (!editing && !canProbe)}>
            {saving ? "Saving…" : editing ? "Save changes" : "Save & use"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
