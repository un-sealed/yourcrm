"use client"

import { useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Button, ErrorState, Field, Skeleton, Tabs, TextField, cn } from "@unsealed-crm/ui"
import { CopyButton } from "@/components/copy-button"
import { Card, CardHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { publicApiUrl } from "@/lib/env"
import { CodeBlock, Notice } from "../settings/admin-kit"
import {
  assistantAccessChoices,
  assistantAddress,
  setupExamples,
  type AssistantAccess,
  type RecordVisibility,
  type SetupExample,
} from "./assistant-setup"
import type { PublicApiKeyCreated } from "./types"

/**
 * Connecting an AI assistant outside the product, in three steps (spec 39-mcp).
 *
 * The key made here has the scope `mcp`: it opens `/mcp` and nothing else. A full API key would
 * work there too, but an assistant that can also send web requests could then change records
 * directly, without the approval this tab promises.
 *
 * The page keeps the new key, not this component: switching tabs removes the component, and the
 * key cannot be shown a second time.
 */
export function ConnectAssistant({
  created,
  onCreated,
}: {
  created: PublicApiKeyCreated | null
  onCreated: (created: PublicApiKeyCreated | null) => void
}) {
  const address = assistantAddress(publicApiUrl(), usePageOrigin())
  return (
    <Card aria-labelledby="connect-assistant">
      <CardHeader
        id="connect-assistant"
        title="Connect an AI assistant"
        subtitle="Claude Code, Cursor, VS Code and similar programs can look things up in your CRM and suggest changes. A person approves every change."
      />
      <ol className="flex flex-col gap-6">
        <Step number={1} title="Create a key">
          {created ? (
            <NewKey created={created} onAnother={() => onCreated(null)} />
          ) : (
            <CreateKey onCreated={onCreated} />
          )}
        </Step>
        <Step number={2} title="Add the CRM to your assistant">
          <AddToAssistant address={address} apiKey={created?.key ?? null} />
        </Step>
        <Step number={3} title="Try it">
          <p>Ask something like “Which deals do we expect to close this month?”</p>
          <p>
            Suggested changes wait under{" "}
            <Link
              href="/app/ai/governance"
              className="font-semibold text-ink-primary underline underline-offset-2"
            >
              AI approvals
            </Link>
            . Nobody can approve what their own key suggested, so a colleague has to do it.
          </p>
          <p>To disconnect an assistant, revoke its key on the tab API keys.</p>
        </Step>
      </ol>
    </Card>
  )
}

function Step({
  number,
  title,
  children,
}: {
  number: number
  title: string
  children: React.ReactNode
}) {
  return (
    <li className="flex flex-col gap-3 border-t border-border pt-6 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-[13px] font-semibold text-surface-1"
        >
          {number}
        </span>
        <h3 className="text-[15px] font-semibold text-ink-primary">{title}</h3>
      </div>
      <div className="flex max-w-[804px] flex-col gap-3 text-sm text-ink-secondary sm:pl-11">
        {children}
      </div>
    </li>
  )
}

function CreateKey({ onCreated }: { onCreated: (created: PublicApiKeyCreated) => void }) {
  const [role, setRole] = useState<AssistantAccess["role"]>("viewer")
  const [name, setName] = useState("AI assistant")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // What a member may see decides which keys make sense, and what they are called.
  const visibility = useQuery({
    queryKey: ["workspace-record-visibility"],
    queryFn: async ({ signal }) => {
      const workspace = await apiFetch<{ recordVisibility?: RecordVisibility }>(
        "/api/v1/settings/workspace",
        { signal },
      )
      return workspace.recordVisibility ?? "own"
    },
  })

  if (visibility.isPending) {
    return (
      <div className="grid gap-2 md:grid-cols-2" aria-busy="true">
        {[0, 1].map((key) => (
          <Skeleton key={key} className="h-[88px] w-full rounded-[18px]" />
        ))}
      </div>
    )
  }
  if (visibility.isError) {
    return (
      <ErrorState
        message="We couldn't load this workspace's settings."
        onRetry={() => void visibility.refetch()}
      />
    )
  }

  const create = async () => {
    setSubmitting(true)
    setError(null)
    try {
      onCreated(
        await apiFetch<PublicApiKeyCreated>("/api/v1/api-webhooks/keys", {
          method: "POST",
          body: { name: name.trim(), role, scope: "mcp" },
        }),
      )
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create this key.")
      setSubmitting(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void create()
      }}
    >
      <div
        role="radiogroup"
        aria-label="What the assistant may do"
        className="grid gap-2 md:grid-cols-2"
      >
        {assistantAccessChoices(visibility.data).map((choice) => (
          <AccessChoice
            key={choice.role}
            choice={choice}
            selected={choice.role === role}
            onSelect={() => setRole(choice.role)}
          />
        ))}
      </div>
      <Field
        label="Name"
        htmlFor="assistant-key-name"
        hint="Which program will use it? The audit log shows this name."
        required
      >
        <TextField
          id="assistant-key-name"
          value={name}
          required
          maxLength={255}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </Field>
      {error !== null ? <Notice tone="error">{error}</Notice> : null}
      <div>
        <Button type="submit" disabled={submitting || name.trim() === ""}>
          {submitting ? "Creating…" : "Create key"}
        </Button>
      </div>
    </form>
  )
}

function AccessChoice({
  choice,
  selected,
  onSelect,
}: {
  choice: AssistantAccess
  selected: boolean
  onSelect: () => void
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer gap-3 rounded-[18px] p-4 transition-colors focus-within:ring-2 focus-within:ring-border-strong",
        selected ? "bg-volt-soft ring-1 ring-inset ring-volt" : "bg-surface-2 hover:bg-border/60",
      )}
    >
      <input
        type="radio"
        name="assistant-access"
        value={choice.role}
        checked={selected}
        onChange={onSelect}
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
        <span className="block font-semibold text-ink-primary">{choice.title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-ink-secondary">
          {choice.description}
        </span>
      </span>
    </label>
  )
}

function NewKey({ created, onAnother }: { created: PublicApiKeyCreated; onAnother: () => void }) {
  return (
    <>
      <Notice tone="success">
        {`The key “${created.apiKey.name}” is ready and filled in below. Copy it now if you need it elsewhere: it is shown only once.`}
      </Notice>
      <Snippet text={created.key} copyLabel="Copy key" />
      <div>
        <Button type="button" variant="outline" size="sm" onClick={onAnother}>
          Create another key
        </Button>
      </div>
    </>
  )
}

function AddToAssistant({ address, apiKey }: { address: string; apiKey: string | null }) {
  const [program, setProgram] = useState<SetupExample["id"]>("claude-code")
  return (
    <>
      <p>
        {apiKey === null
          ? "Replace YOUR_KEY with the key from step 1."
          : "Your new key is already filled in. Keep it to yourself, like a password."}
      </p>
      <Tabs
        ariaLabel="Your assistant"
        value={program}
        onValueChange={(next) => setProgram(next as SetupExample["id"])}
        items={setupExamples(address, apiKey).map((example) => ({
          value: example.id,
          label: example.program,
          content: (
            <div className="flex flex-col gap-2">
              <p>{example.instruction}</p>
              <Snippet text={example.code} copyLabel="Copy" />
            </div>
          ),
        }))}
      />
      <p>The address of your CRM for assistants:</p>
      <Snippet text={address} copyLabel="Copy address" />
      <p className="text-[13px] text-ink-muted">
        Programs that ask you to sign in, instead of asking for a key, cannot connect yet.
      </p>
    </>
  )
}

function Snippet({ text, copyLabel }: { text: string; copyLabel: string }) {
  return (
    <div className="flex flex-col rounded-[16px] bg-surface-2">
      <CodeBlock className="whitespace-pre-wrap break-all pb-1">{text}</CodeBlock>
      <div className="flex justify-end px-2 pb-2">
        <CopyButton text={text} label={copyLabel} className="hover:bg-surface-1" />
      </div>
    </div>
  )
}

/** Empty while the server renders: only the browser knows which address it opened. */
function usePageOrigin(): string {
  return useSyncExternalStore(
    neverChanges,
    () => window.location.origin,
    () => "",
  )
}

const neverChanges = () => () => undefined
