"use client"

import { useEffect, useMemo, useState } from "react"
import { Button, Dialog, Field, Select, TextArea, TextField } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { publicApiUrl } from "@/lib/env"
import { Notice } from "../settings/admin-kit"
import {
  changedFields,
  configFromValues,
  hasStoredSecret,
  initialConfigValues,
  secretNeededBecause,
  type ConfigValues,
} from "./config-form"
import type {
  IntegrationConfigField,
  IntegrationConnection,
  IntegrationConnectionDetail,
  IntegrationProviderSummary,
} from "./types"

export type ConnectionDraft = {
  provider: IntegrationProviderSummary
  /** The connection being changed; null while connecting a new account. */
  connection: IntegrationConnection | null
  /** An earlier, disconnected account: its settings fill the form. */
  previous?: IntegrationConnection
  /** Said on top, such as that the account was connected and one step is left. */
  message?: string
}

/**
 * Connect an account, or change its settings and secrets.
 *
 * Secrets only go up: the API never sends one back, so the inputs start
 * empty and an empty one keeps what is stored.
 */
export function ConnectionDialog({
  draft,
  onClose,
  onSaved,
  onFailed,
}: {
  draft: ConnectionDraft
  onClose: () => void
  /** `detail` is set after connecting a new account. */
  onSaved: (name: string, detail: IntegrationConnectionDetail | null) => void
  /** A refused connection is kept with its error, so the list behind has changed. */
  onFailed: () => void
}) {
  const { provider, connection } = draft
  const source = connection ?? draft.previous ?? null
  const fields = provider.configFields
  const before = useMemo(
    () => initialConfigValues(fields, source?.config ?? (source ? {} : null)),
    [fields, source],
  )
  const [name, setName] = useState(source?.displayName ?? provider.displayName)
  const [values, setValues] = useState<ConfigValues>(before)
  const [secret, setSecret] = useState("")
  const [webhookSecret, setWebhookSecret] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const secretLabel = provider.secretLabel ?? "API key"
  const changed = changedFields(fields, before, values)
  const neededBecause = connection ? secretNeededBecause(connection, changed) : null

  const save = async () => {
    if (!connection) {
      const detail = await apiFetch<IntegrationConnectionDetail>("/api/v1/integrations", {
        method: "POST",
        body: {
          providerId: provider.id,
          displayName: name.trim(),
          config: configFromValues(fields, values, source?.config),
          apiKey: secret,
          ...(webhookSecret.trim() === "" ? {} : { webhookSecret: webhookSecret.trim() }),
        },
      })
      onSaved(detail.connection.displayName, detail)
      return
    }

    const config =
      changed.length > 0 ? configFromValues(fields, values, connection.config) : undefined
    const secrets = {
      ...(secret === "" ? {} : { apiKey: secret, ...(config ? { config } : {}) }),
      ...(webhookSecret.trim() === "" ? {} : { webhookSecret: webhookSecret.trim() }),
    }
    if (Object.keys(secrets).length > 0) {
      await apiFetch(`/api/v1/integrations/${connection.id}/credentials`, {
        method: "POST",
        body: secrets,
      })
    }
    const rest = {
      ...(name.trim() === connection.displayName ? {} : { displayName: name.trim() }),
      // Together with a new secret the settings were sent above, and checked as a pair.
      ...(config && secret === "" ? { config } : {}),
    }
    if (Object.keys(rest).length > 0) {
      await apiFetch(`/api/v1/integrations/${connection.id}`, { method: "PATCH", body: rest })
    }
    onSaved(name.trim(), null)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      await save()
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "We could not reach the service. Check your connection and try again.",
      )
      onFailed()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={connection ? `${connection.displayName} settings` : `Connect ${provider.displayName}`}
      description={
        connection
          ? "Changes are checked with the provider before they are saved."
          : "We check the details with the provider first."
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        {draft.message ? <Notice tone="success">{draft.message}</Notice> : null}
        {provider.simulated ? (
          <Notice tone="info">This is a simulation for development. It delivers nothing.</Notice>
        ) : null}

        <Field label="Name" htmlFor="integration-name" hint="Shown in this list only." required>
          <TextField
            id="integration-name"
            value={name}
            required
            maxLength={255}
            onChange={(event) => setName(event.currentTarget.value)}
          />
        </Field>

        {fields.map((field) => (
          <ConfigFieldInput
            key={field.name}
            field={field}
            value={values[field.name] ?? ""}
            onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
          />
        ))}

        <Field
          label={
            connection && hasStoredSecret(connection)
              ? `New ${lowerFirst(secretLabel)}`
              : secretLabel
          }
          htmlFor="integration-secret"
          hint={
            neededBecause ??
            (connection
              ? "Leave it empty to keep the current one."
              : [provider.secretHelp, "It is stored encrypted and never shown again."]
                  .filter(Boolean)
                  .join(" "))
          }
          required={!connection || neededBecause !== null}
        >
          <TextField
            id="integration-secret"
            type="password"
            autoComplete="off"
            value={secret}
            required={!connection || neededBecause !== null}
            onChange={(event) => setSecret(event.currentTarget.value)}
          />
        </Field>

        {provider.supportsWebhooks ? (
          <Receiving
            provider={provider}
            connection={connection}
            webhookSecret={webhookSecret}
            onWebhookSecret={setWebhookSecret}
          />
        ) : null}

        {error !== null ? <Notice tone="error">{error}</Notice> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Checking…" : connection ? "Save" : "Connect"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** One input drawn from the API's description of a setting. */
function ConfigFieldInput({
  field,
  value,
  onChange,
}: {
  field: IntegrationConfigField
  value: string
  onChange: (value: string) => void
}) {
  const id = `integration-config-${field.name}`
  const shared = {
    id,
    value,
    required: field.required,
    placeholder: field.placeholder ?? undefined,
  }
  const hint =
    field.kind === "list"
      ? [field.help, "One per line."].filter(Boolean).join(" ")
      : (field.help ?? undefined)
  return (
    <Field label={field.label} htmlFor={id} hint={hint} required={field.required}>
      {field.kind === "select" ? (
        <Select
          id={id}
          value={value}
          required={field.required}
          onChange={(event) => onChange(event.currentTarget.value)}
          options={field.options ?? []}
        />
      ) : field.kind === "list" ? (
        <TextArea {...shared} rows={3} onChange={(event) => onChange(event.currentTarget.value)} />
      ) : (
        <TextField
          {...shared}
          type={field.kind === "text" ? "text" : field.kind}
          autoComplete="off"
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </Field>
  )
}

/**
 * What the provider sends to us: replies, delivery news, events. It needs our
 * address on their side and their signing secret on ours, in that order, so
 * the secret can only be entered once the connection exists.
 */
function Receiving({
  provider,
  connection,
  webhookSecret,
  onWebhookSecret,
}: {
  provider: IntegrationProviderSummary
  connection: IntegrationConnection | null
  webhookSecret: string
  onWebhookSecret: (value: string) => void
}) {
  const [address, setAddress] = useState<string | null>(null)
  const [hasSecret, setHasSecret] = useState(false)
  const [copied, setCopied] = useState(false)
  const connectionId = connection?.id

  useEffect(() => {
    if (!connectionId) return
    const controller = new AbortController()
    apiFetch<IntegrationConnectionDetail>(`/api/v1/integrations/${connectionId}`, {
      signal: controller.signal,
    })
      .then((detail) => {
        const origin = publicApiUrl() || window.location.origin
        setAddress(detail.webhookPath ? `${origin}${detail.webhookPath}` : null)
        setHasSecret(detail.credentials.some((credential) => credential.kind === "webhook_secret"))
      })
      .catch(() => {
        // The rest of the form works without the address; it simply is not shown.
      })
    return () => controller.abort()
  }, [connectionId])

  if (!connection) {
    return (
      <Notice tone="info">
        To receive from {provider.displayName} as well, open Settings on the connection afterwards.
      </Notice>
    )
  }

  return (
    <fieldset className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4">
      <legend className="sr-only">Receiving</legend>
      <p className="text-sm font-semibold text-ink-primary">Receiving</p>
      {provider.webhookHelp ? (
        <p className="text-[13px] leading-relaxed text-ink-secondary">{provider.webhookHelp}</p>
      ) : null}
      {address ? (
        <div className="flex items-center gap-2 rounded-ctl bg-surface-1 py-1.5 pl-3 pr-1.5">
          <code className="min-w-0 flex-1 break-all text-[12px] text-ink-primary">{address}</code>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(address)
                .then(() => setCopied(true))
                .catch(() => setCopied(false))
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      ) : null}
      <Field
        label={hasSecret ? "New signing secret" : "Signing secret"}
        htmlFor="integration-webhook-secret"
        hint={
          hasSecret
            ? "Leave it empty to keep the current one."
            : "Until it is entered, nothing that arrives at this address is accepted."
        }
      >
        <TextField
          id="integration-webhook-secret"
          type="password"
          autoComplete="off"
          minLength={16}
          value={webhookSecret}
          onChange={(event) => onWebhookSecret(event.currentTarget.value)}
        />
      </Field>
    </fieldset>
  )
}

/** "Password" -> "password", but "API key" stays as it is. */
function lowerFirst(label: string): string {
  return /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label
}
