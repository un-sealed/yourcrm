"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  cn,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Skeleton,
  TextField,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { ChannelNotice } from "@/components/channel-notice"
import { useChannel } from "@/lib/use-channels"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  Monogram,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { downloadFile } from "@/components/files/file-links"
import { formatBytes } from "@/components/files/types"
import { EmailComposer } from "../composer"
import {
  emailRecipientsLine,
  emailSenderLabel,
  emailStatusTone,
  emailThreadTitle,
  formatEmailTimestamp,
  type EmailMessageAttachmentMeta,
  type EmailMessageDetailResponse,
  type EmailThreadDetailResponse,
} from "../types"

/**
 * Thread detail: every message in order, then a reply composer.
 *
 * Bodies are rendered as TEXT inside a `whitespace-pre-wrap` block. There is
 * no `dangerouslySetInnerHTML` anywhere in this module: the API returns a
 * text rendering that the server derived from the provider's HTML with
 * scripts, styles, iframes, event handlers and `javascript:` URLs already
 * stripped (`packages/crm/src/email/sanitize.ts`), and React escapes what is
 * left. Rich HTML display is P1 and needs a real sanitiser dependency.
 *
 * Layout (docs/design/DASHBOARD-REDESIGN.md §4, detail archetype): hero with
 * quick actions, then the conversation card — messages as bubbles, our own
 * in ink, theirs on surface-2 — with the reply composer docked at its foot,
 * beside the linked-records and facts cards.
 */

const ICONS = {
  reply: <path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  archive: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1.5" />
      <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
    </>
  ),
  paperclip: (
    <path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6L15 7.6" />
  ),
}
export default function EmailThreadDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const access = useWorkspaceAccess()
  const channel = useChannel("email")
  const canSend = access.can("send_external") && channel.available
  const canUpdate = access.can("update")
  const updateDenied = access.reason("update") ?? undefined
  const [detail, setDetail] = useState<EmailThreadDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [personId, setPersonId] = useState("")
  const [companyId, setCompanyId] = useState("")
  const [dealId, setDealId] = useState("")
  const [saving, setSaving] = useState(false)
  const [replying, setReplying] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<EmailThreadDetailResponse>(`/api/v1/email/threads/${id}`)
      setDetail(data)
      setPersonId(data.thread.personId ?? "")
      setCompanyId(data.thread.companyId ?? "")
      setDealId(data.thread.dealId ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this thread.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const patchThread = async (body: Record<string, unknown>, successTitle: string) => {
    setSaving(true)
    try {
      await apiFetch(`/api/v1/email/threads/${id}`, { method: "PATCH", body })
      toast({ title: successTitle })
      await load()
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/email/threads/${id}`, { method: "DELETE" })
      toast({ title: "Thread deleted", description: "It can be restored from trash." })
      router.push("/app/email")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading email thread"
      >
        <Skeleton className="h-8 w-24 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[460px] rounded-card" />
          <Skeleton className="h-[360px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || detail === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/email" label="Email" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This thread does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const { thread, messages } = detail
  const lastMessage = messages[messages.length - 1]
  const title = emailThreadTitle(thread)
  const toggleArchive = () => {
    if (saving) return
    void patchThread(
      { status: thread.status === "open" ? "archived" : "open" },
      thread.status === "open" ? "Thread archived" : "Thread reopened",
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/email" label="Email" className="mb-4" />
      <ChannelNotice channel="email" />

      <RecordHero
        name={title}
        actions={
          <>
            {lastMessage && canSend ? (
              <QuickAction
                label={replying ? "Close reply" : "Reply"}
                icon={ICONS.reply}
                onClick={() => setReplying((open) => !open)}
              />
            ) : null}
            {canUpdate ? (
              <QuickAction
                label={thread.status === "open" ? "Archive" : "Reopen"}
                icon={ICONS.archive}
                tone="plain"
                onClick={toggleArchive}
                disabled={saving}
              />
            ) : null}
            <span className="ml-auto" />
            {access.can("delete") ? (
              <QuickAction
                label="Delete"
                icon={PAGE_ICONS.trash}
                tone="danger"
                onClick={() => setConfirmDelete(true)}
              />
            ) : null}
          </>
        }
      >
        <RecordHeader
          title={title}
          subtitle={`${thread.messageCount} message${thread.messageCount === 1 ? "" : "s"} · last activity ${formatEmailTimestamp(thread.lastMessageAt)}`}
          status={{ label: thread.status, tone: thread.status === "open" ? "info" : "secondary" }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card className="p-0 md:p-0">
            <section aria-label="Messages" className="p-5 md:p-6">
              <CardHeader
                title="Conversation"
                subtitle={`${messages.length} in this thread, oldest first`}
              />
              {messages.length === 0 ? (
                <EmptyState
                  title="No messages in this thread"
                  description="Messages appear here as they are sent or received."
                />
              ) : (
                <ol className="flex flex-col gap-5">
                  {messages.map((item) => (
                    <EmailMessageBubble key={item.message.id} detail={item} />
                  ))}
                </ol>
              )}
            </section>

            {lastMessage && canSend ? (
              <section
                aria-label="Reply"
                className="rounded-b-card border-t border-border bg-surface-1 p-4 md:p-5"
              >
                {replying ? (
                  <EmailComposer
                    variant="reply"
                    threadId={thread.id}
                    replyToMessageId={lastMessage.message.id}
                    defaultSubject={title.startsWith("Re:") ? title : `Re: ${title}`}
                    defaultTo={lastMessage.message.fromAddress ?? ""}
                    submitLabel="Send reply"
                    onCancel={() => setReplying(false)}
                    onSent={() => {
                      setReplying(false)
                      void load()
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setReplying(true)}
                    className="flex h-12 w-full items-center gap-3 rounded-pill bg-surface-2 pl-5 pr-1.5 text-left text-sm text-ink-muted transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      Write a reply to{" "}
                      {lastMessage.message.fromName ||
                        lastMessage.message.fromAddress ||
                        "this thread"}
                      …
                    </span>
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-surface-1"
                    >
                      <Icon className="h-4 w-4">{ICONS.reply}</Icon>
                    </span>
                  </button>
                )}
              </section>
            ) : null}
          </Card>
        }
        side={
          <>
            <Card aria-labelledby="linked-records-title">
              <CardHeader
                id="linked-records-title"
                title="Linked records"
                subtitle="File this thread on a person, company or deal."
              />
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  void patchThread(
                    {
                      personId: personId.trim() === "" ? null : personId.trim(),
                      companyId: companyId.trim() === "" ? null : companyId.trim(),
                      dealId: dealId.trim() === "" ? null : dealId.trim(),
                    },
                    "Thread links updated",
                  )
                }}
              >
                <Field label="Person" htmlFor="thread-person">
                  <TextField
                    id="thread-person"
                    disabled={!canUpdate}
                    value={personId}
                    onChange={(e) => setPersonId(e.currentTarget.value)}
                    placeholder="Person id"
                  />
                </Field>
                <Field label="Company" htmlFor="thread-company">
                  <TextField
                    id="thread-company"
                    disabled={!canUpdate}
                    value={companyId}
                    onChange={(e) => setCompanyId(e.currentTarget.value)}
                    placeholder="Company id"
                  />
                </Field>
                <Field label="Deal" htmlFor="thread-deal">
                  <TextField
                    id="thread-deal"
                    disabled={!canUpdate}
                    value={dealId}
                    onChange={(e) => setDealId(e.currentTarget.value)}
                    placeholder="Deal id"
                  />
                </Field>
                <div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={saving || !canUpdate}
                    title={updateDenied}
                  >
                    {saving ? "Saving…" : "Save links"}
                  </Button>
                </div>
              </form>
            </Card>
            <Card aria-labelledby="thread-about-title">
              <CardHeader id="thread-about-title" title="About" />
              <PropertyList
                items={[
                  { label: "Status", value: <span className="capitalize">{thread.status}</span> },
                  {
                    label: "Messages",
                    value: <span className="tabular-nums">{thread.messageCount}</span>,
                  },
                  { label: "Last activity", value: formatEmailTimestamp(thread.lastMessageAt) },
                  { label: "Created", value: new Date(thread.createdAt).toLocaleDateString() },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this thread?"
        description="The thread and its messages move to trash."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}

const FILE_CHIP =
  "inline-flex h-7 max-w-full items-center gap-1.5 rounded-pill bg-surface-1 px-2.5 text-[12px] font-semibold text-ink-secondary"

/** A file of a message: saves it, or says that there is nothing behind the name. */
function MessageFile({ attachment }: { attachment: EmailMessageAttachmentMeta }) {
  const { fileId, fileName, sizeBytes } = attachment
  const icon = <Icon className="h-3.5 w-3.5 shrink-0">{ICONS.paperclip}</Icon>
  if (fileId === null) {
    return (
      <span className={FILE_CHIP}>
        {icon}
        <span className="truncate">{fileName}</span>
        <span className="shrink-0 font-normal text-ink-muted">not saved</span>
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={() => void downloadFile(fileId)}
      aria-label={`Download ${fileName}`}
      className={cn(
        FILE_CHIP,
        "hover:text-ink-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
      )}
    >
      {icon}
      <span className="truncate">{fileName}</span>
      {typeof sizeBytes === "number" && sizeBytes > 0 ? (
        <span className="shrink-0 font-normal text-ink-muted">{formatBytes(sizeBytes)}</span>
      ) : null}
    </button>
  )
}

/**
 * One message as a chat bubble: our outbound mail in ink on the right,
 * inbound on surface-2 on the left. Headers, delivery status, attachments
 * and the text body all travel inside the bubble.
 */
function EmailMessageBubble({ detail }: { detail: EmailMessageDetailResponse }) {
  const { message, participants, attachments } = detail
  const timestamp = message.sentAt ?? message.receivedAt ?? message.createdAt
  const toLine = emailRecipientsLine(participants, "to")
  const ccLine = emailRecipientsLine(participants, "cc")
  const sender = emailSenderLabel(detail)
  const own = message.direction !== "inbound"

  return (
    <li className={cn("flex items-end gap-3", own ? "flex-row-reverse" : "flex-row")}>
      <Monogram name={message.fromName ?? message.fromAddress ?? sender} size="sm" />
      <article
        className={cn(
          "min-w-0 max-w-[85%] rounded-[22px] px-4 py-3",
          own
            ? "rounded-br-md bg-brand text-surface-1"
            : "rounded-bl-md bg-surface-2 text-ink-primary",
        )}
      >
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{sender}</p>
            {toLine !== "" ? (
              <p className={cn("truncate text-[12px]", own ? "opacity-70" : "text-ink-muted")}>
                To: {toLine}
              </p>
            ) : null}
            {ccLine !== "" ? (
              <p className={cn("truncate text-[12px]", own ? "opacity-70" : "text-ink-muted")}>
                Cc: {ccLine}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Badge tone="secondary">{message.direction}</Badge>
            <Badge tone={emailStatusTone(message.status)}>{message.status}</Badge>
          </div>
        </header>

        {message.lastError !== null ? (
          <p className="mt-2 rounded-ctl bg-bad-soft px-2.5 py-1.5 text-[12px] font-medium text-bad">
            {message.lastError}
          </p>
        ) : null}

        {/* Plain text only — see the note at the top of this file. */}
        <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">
          {message.bodyText ?? message.snippet ?? ""}
        </p>

        {attachments.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Attachments">
            {attachments.map((attachment) => (
              <li key={attachment.id} className="max-w-full">
                <MessageFile attachment={attachment} />
              </li>
            ))}
          </ul>
        ) : null}

        <time
          className={cn(
            "mt-2 block text-right text-[11.5px]",
            own ? "opacity-70" : "text-ink-muted",
          )}
          dateTime={timestamp}
        >
          {formatEmailTimestamp(timestamp)}
        </time>
      </article>
    </li>
  )
}
