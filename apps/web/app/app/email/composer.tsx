"use client"

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Button, Field, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { FileTypeTile } from "@/components/files/file-tile"
import { formatBytes, type StoredFile } from "@/components/files/types"
import { UploadArea } from "@/components/files/upload-area"
import { takeBackUpload } from "@/components/files/upload-client"
import { useUploads } from "@/components/files/use-uploads"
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

/** What mail servers still take, see MAX_EMAIL_ATTACHMENT_BYTES of the email service. */
const MAX_ATTACHED_BYTES = 18 * 1024 * 1024
const MAX_ATTACHED_FILES = 25

/** What is wrong with sending all of these in one email, or null. */
export function attachmentProblem(files: readonly { size: number }[]): string | null {
  if (files.length > MAX_ATTACHED_FILES) {
    return `One email can carry up to ${MAX_ATTACHED_FILES} files.`
  }
  const total = files.reduce((sum, file) => sum + file.size, 0)
  return total > MAX_ATTACHED_BYTES
    ? `The files of one email can have up to ${formatBytes(MAX_ATTACHED_BYTES)} together.`
    : null
}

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
  const [attached, setAttached] = useState<StoredFile[]>([])
  const [filesError, setFilesError] = useState<string | null>(null)
  const addAttached = useCallback((file: StoredFile) => {
    setFilesError(null)
    setAttached((files) => [...files, file])
  }, [])
  const uploads = useUploads({
    scope: `email:${useId()}`,
    forEmail: true,
    onUploaded: addAttached,
  })
  const takeOut = (file: StoredFile) => {
    setAttached((files) => files.filter(({ id }) => id !== file.id))
    takeBackUpload(file.id)
  }
  // The files wait for this one email. Once the form is gone, by Cancel, "Close reply" or a click
  // on another page, nobody can send them any more.
  const giveUpFiles = useRef(() => {})
  useEffect(() => {
    giveUpFiles.current = () => {
      // While it is being sent, they may belong to the email already.
      if (sending) return
      for (const { id } of attached) takeBackUpload(id)
      for (const { id } of uploads.items) uploads.cancel(id)
    }
  })
  useEffect(() => () => giveUpFiles.current(), [])

  const dirty =
    to !== defaultTo ||
    subject !== defaultSubject ||
    body !== "" ||
    cc !== "" ||
    attached.length > 0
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

    if (uploads.items.length > 0) {
      setFilesError(
        uploads.busy
          ? "Your files are still uploading. Wait a moment, or cancel them."
          : "Not every file was uploaded. Try again or remove it before sending.",
      )
      return
    }

    setError(null)
    setFilesError(null)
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
          ...(attached.length === 0
            ? {}
            : { attachments: attached.map((file) => ({ fileId: file.id })) }),
          ...(personId.trim() === "" ? {} : { personId: personId.trim() }),
          ...(dealId.trim() === "" ? {} : { dealId: dealId.trim() }),
        },
      })
      toast({ title: "Email sent", description: `To ${recipients.valid[0]?.address ?? ""}` })
      setBody("")
      setCc("")
      setBcc("")
      setAttached([])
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
  const attachments = (
    <section aria-label="Attachments" className="flex flex-col gap-3">
      <UploadArea
        uploads={uploads}
        label="Attach files"
        hint={`Up to ${formatBytes(MAX_ATTACHED_BYTES)} together.`}
        check={(files) =>
          attachmentProblem([
            ...attached.map((file) => ({ size: file.sizeBytes })),
            ...uploads.items.map((item) => ({ size: item.sizeBytes })),
            ...files,
          ])
        }
      />
      {attached.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Attached files">
          {attached.map((file) => (
            <li
              key={file.id}
              className="flex max-w-full items-center gap-2 rounded-[12px] bg-surface-2 py-1 pl-1.5 pr-1"
            >
              <FileTypeTile mimeType={file.mimeType} fileName={file.fileName} size="sm" />
              <span className="min-w-0 text-[12.5px]">
                <span className="block truncate font-semibold text-ink-primary">
                  {file.fileName}
                </span>
                <span className="text-ink-muted">{formatBytes(file.sizeBytes)}</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={sending}
                aria-label={`Remove ${file.fileName}`}
                onClick={() => takeOut(file)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {filesError !== null ? (
        <p role="alert" className="text-[13px] font-medium text-bad">
          {filesError}
        </p>
      ) : null}
    </section>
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
        {attachments}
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
          {attachments}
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
