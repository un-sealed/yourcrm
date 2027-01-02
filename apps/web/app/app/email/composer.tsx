"use client"

import { useState } from "react"
import { Button, Field, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormSection, Icon } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { parseEmailRecipients, type EmailMessageDetailResponse } from "./types"

export type EmailComposerProps = {
  /** Append to this thread instead of resolving one from the headers. */
  threadId?: string
  /** Reply to this stored message: the server derives In-Reply-To. */
  replyToMessageId?: string
  defaultSubject?: string
  defaultTo?: string
  submitLabel?: string
  onSent?: (sent: EmailMessageDetailResponse) => void
  onCancel?: () => void
  /**
   * `page` — the full create form (FormCard sections + sticky actions).
   * `reply` — compact, docked at the bottom of a thread card.
   */
  variant?: "page" | "reply"
}

const SEND_ICON = (
  <>
    <path d="M22 2 11 13" />
    <path d="m22 2-7 20-4-9-9-4z" />
  </>
)

/**
 * Compose + send. Recipients first, then subject, then the body; advanced
 * fields (cc/bcc, record links) are collapsed until asked for.
 *
 * The composer sends PLAIN TEXT. Rich HTML composition is P1 — and shipping
 * it would mean rendering provider HTML back, which this module
 * deliberately does not do (see `types.ts`).
 */
export function EmailComposer({
  threadId,
  replyToMessageId,
  defaultSubject = "",
  defaultTo = "",
  submitLabel = "Send",
  onSent,
  onCancel,
  variant = "page",
}: EmailComposerProps) {
  const [to, setTo] = useState(defaultTo)
  const [cc, setCc] = useState("")
  const [bcc, setBcc] = useState("")
  const [subject, setSubject] = useState(defaultSubject)
  const [body, setBody] = useState("")
  const [personId, setPersonId] = useState("")
  const [dealId, setDealId] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  const dirty = to !== defaultTo || subject !== defaultSubject || body !== "" || cc !== ""
  useUnsavedGuard(dirty && !sending)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const recipients = parseEmailRecipients(to)
    if (recipients.invalid.length > 0) {
      setError(`Not a valid email address: ${recipients.invalid.join(", ")}`)
      return
    }
    if (recipients.valid.length === 0) {
      setError("Add at least one recipient.")
      return
    }
    if (body.trim() === "") {
      setError("Write a message before sending.")
      return
    }
    const ccList = parseEmailRecipients(cc)
    const bccList = parseEmailRecipients(bcc)
    if (ccList.invalid.length > 0 || bccList.invalid.length > 0) {
      setError(`Not a valid email address: ${[...ccList.invalid, ...bccList.invalid].join(", ")}`)
      return
    }

    setError(null)
    setSending(true)
    try {
      const sent = await apiFetch<EmailMessageDetailResponse>("/api/v1/email/messages", {
        method: "POST",
        body: {
          ...(threadId === undefined ? {} : { threadId }),
          ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
          subject: subject.trim(),
          to: recipients.valid,
          ...(ccList.valid.length === 0 ? {} : { cc: ccList.valid }),
          ...(bccList.valid.length === 0 ? {} : { bcc: bccList.valid }),
          bodyText: body,
          ...(personId.trim() === "" ? {} : { personId: personId.trim() }),
          ...(dealId.trim() === "" ? {} : { dealId: dealId.trim() }),
        },
      })
      toast({ title: "Email sent", description: `To ${recipients.valid[0]?.address ?? ""}` })
      setBody("")
      setCc("")
      setBcc("")
      onSent?.(sent)
    } catch (err) {
      // A 403 here means the caller lacks `send_external`; a 422 means no
      // email integration is connected. Both are actionable, so both are
      // shown verbatim — the API already redacted provider detail.
      setError(err instanceof ApiError ? err.message : "Could not send the email.")
    } finally {
      setSending(false)
    }
  }

  const toField = (
    <Field label="To" htmlFor="email-to" required error={error} hint="Comma separated">
      <TextField
        id="email-to"
        value={to}
        onChange={(e) => setTo(e.currentTarget.value)}
        placeholder="ada@example.com"
        autoComplete="off"
        required
      />
    </Field>
  )
  const subjectField = (
    <Field label="Subject" htmlFor="email-subject">
      <TextField
        id="email-subject"
        value={subject}
        onChange={(e) => setSubject(e.currentTarget.value)}
        placeholder="Q3 budget"
      />
    </Field>
  )
  const bodyField = (
    <Field label="Message" htmlFor="email-body" required>
      <TextArea
        id="email-body"
        value={body}
        onChange={(e) => setBody(e.currentTarget.value)}
        placeholder="Write your message…"
        rows={variant === "reply" ? 5 : 10}
        required
      />
    </Field>
  )
  const advanced = (
    <details className="group rounded-[16px] bg-surface-2 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-ink-primary marker:text-ink-muted">
        Cc, Bcc and record links
      </summary>
      <div className="mt-4 flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Cc" htmlFor="email-cc">
            <TextField
              id="email-cc"
              value={cc}
              onChange={(e) => setCc(e.currentTarget.value)}
              autoComplete="off"
            />
          </Field>
          <Field label="Bcc" htmlFor="email-bcc">
            <TextField
              id="email-bcc"
              value={bcc}
              onChange={(e) => setBcc(e.currentTarget.value)}
              autoComplete="off"
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Link to person" htmlFor="email-person">
            <TextField
              id="email-person"
              value={personId}
              onChange={(e) => setPersonId(e.currentTarget.value)}
              placeholder="Person id"
            />
          </Field>
          <Field label="Link to deal" htmlFor="email-deal">
            <TextField
              id="email-deal"
              value={dealId}
              onChange={(e) => setDealId(e.currentTarget.value)}
              placeholder="Deal id"
            />
          </Field>
        </div>
      </div>
    </details>
  )
  const submitButton = (
    <Button type="submit" disabled={sending}>
      <Icon className="h-4 w-4">{SEND_ICON}</Icon>
      {sending ? "Sending…" : submitLabel}
    </Button>
  )

  if (variant === "reply") {
    return (
      <form onSubmit={submit} className="flex flex-col gap-4" aria-label="Compose email">
        <div className="grid gap-4 sm:grid-cols-2">
          {toField}
          {subjectField}
        </div>
        {bodyField}
        {advanced}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onCancel ? (
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          {submitButton}
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={submit} aria-label="Compose email">
      <FormCard>
        <FormSection title="Recipients" description="Who receives it, and what it is about.">
          {toField}
          {subjectField}
        </FormSection>
        <FormSection
          title="Message"
          description="Sent as plain text. Replies thread automatically."
        >
          {bodyField}
        </FormSection>
        <FormSection
          title="Copies and links"
          description="Optional. Copy others in, or file the thread on a record."
        >
          {advanced}
        </FormSection>
      </FormCard>
      <FormActions>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        {submitButton}
      </FormActions>
    </form>
  )
}
