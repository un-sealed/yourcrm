"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useParams } from "next/navigation"
import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  Select,
  Skeleton,
  TextArea,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { ChannelNotice } from "@/components/channel-notice"
import { useChannel } from "@/lib/use-channels"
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
import {
  isWhatsAppSessionWindowOpen,
  type WhatsAppConversation,
  type WhatsAppMessage,
  type WhatsAppMessageListResponse,
  type WhatsAppTemplate,
  type WhatsAppTemplateListResponse,
} from "../types"

const STATUS_TONE: Record<
  WhatsAppMessage["status"],
  "secondary" | "info" | "success" | "destructive"
> = {
  queued: "secondary",
  sent: "info",
  delivered: "info",
  read: "success",
  failed: "destructive",
}

function formatTimestamp(value: string | null): string {
  if (!value) return ""
  try {
    return new Date(value).toLocaleString()
  } catch {
    return ""
  }
}

const SEND_ICON = (
  <>
    <path d="M22 2 11 13" />
    <path d="m22 2-7 20-4-9-9-4z" />
  </>
)

/**
 * One chat bubble: ours in ink on the right, theirs on surface-2 on the left.
 * Never render inbound message text as HTML — this is a plain-text node, not
 * dangerouslySetInnerHTML.
 */
function MessageBubble({ message }: { message: WhatsAppMessage }) {
  const outbound = message.direction === "outbound"
  return (
    <li className={cn("flex", outbound ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "flex max-w-[80%] flex-col gap-1 rounded-[20px] px-4 py-2.5 text-sm",
          outbound
            ? "rounded-br-md bg-brand text-surface-1"
            : "rounded-bl-md bg-surface-2 text-ink-primary",
        )}
      >
        {message.kind === "template" ? (
          <span className="text-[11.5px] font-semibold opacity-70">Template message</span>
        ) : null}
        {message.body ? (
          <p className="whitespace-pre-wrap break-words leading-relaxed">{message.body}</p>
        ) : null}
        {/* WhatsApp tells us that there is a file, and keeps the file. */}
        {message.mediaContentType ? (
          <p className="break-words italic opacity-70">
            {message.mediaFileName ? `File: ${message.mediaFileName}.` : "A file."} Open it in
            WhatsApp.
          </p>
        ) : message.body ? null : (
          <p className="italic opacity-70">No content</p>
        )}
        <div className="flex items-center justify-end gap-2 text-[11.5px]">
          <span className="opacity-70">{formatTimestamp(message.createdAt)}</span>
          {outbound ? <Badge tone={STATUS_TONE[message.status]}>{message.status}</Badge> : null}
        </div>
        {message.status === "failed" && message.error ? (
          <p className="rounded-ctl bg-bad-soft px-2.5 py-1 text-[12px] font-medium text-bad">
            Failed: {message.error}
          </p>
        ) : null}
      </div>
    </li>
  )
}

export default function WhatsAppThreadPage() {
  const params = useParams<{ id: string }>()
  const id = params.id
  const access = useWorkspaceAccess()
  const channel = useChannel("whatsapp")
  const canSend = access.can("send_external") && channel.available

  const [conversation, setConversation] = useState<WhatsAppConversation | null>(null)
  const [messages, setMessages] = useState<WhatsAppMessage[]>([])
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [textBody, setTextBody] = useState("")
  const [templateId, setTemplateId] = useState("")
  const [variablesInput, setVariablesInput] = useState("")
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const threadRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [conv, msgs] = await Promise.all([
        apiFetch<WhatsAppConversation>(`/api/v1/whatsapp/conversations/${id}`),
        apiFetchRaw<WhatsAppMessageListResponse>(
          `/api/v1/whatsapp/conversations/${id}/messages?limit=100&order=asc`,
        ),
      ])
      setConversation(conv)
      setMessages(msgs.data)
      const tmpls = await apiFetchRaw<WhatsAppTemplateListResponse>(
        `/api/v1/whatsapp/templates?connectionId=${encodeURIComponent(conv.connectionId)}`,
      )
      setTemplates(tmpls.data.filter((t) => t.status === "approved"))
      if (conv.unreadCount > 0) {
        void apiFetch(`/api/v1/whatsapp/conversations/${id}/read`, { method: "POST" }).catch(
          () => undefined,
        )
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this conversation.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const windowOpen = useMemo(
    () => (conversation ? isWhatsAppSessionWindowOpen(conversation.lastInboundAt) : false),
    [conversation],
  )

  // Keep the newest message in view, like any chat.
  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, loading])

  const selectedTemplate = templates.find((t) => t.id === templateId) ?? null

  const sendText = async (e: React.FormEvent) => {
    e.preventDefault()
    if (textBody.trim() === "") return
    setSending(true)
    setSendError(null)
    try {
      const message = await apiFetch<WhatsAppMessage>(
        `/api/v1/whatsapp/conversations/${id}/messages`,
        { method: "POST", body: { kind: "text", body: textBody.trim() } },
      )
      setMessages((prev) => [...prev, message])
      setTextBody("")
    } catch (err) {
      setSendError(err instanceof ApiError ? err.message : "Could not send the message.")
    } finally {
      setSending(false)
    }
  }

  const sendTemplateMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedTemplate) {
      setSendError("Choose a template first.")
      return
    }
    setSending(true)
    setSendError(null)
    try {
      const variables = variablesInput
        .split(",")
        .map((v) => v.trim())
        .filter((v) => v !== "")
      const message = await apiFetch<WhatsAppMessage>(
        `/api/v1/whatsapp/conversations/${id}/messages`,
        { method: "POST", body: { kind: "template", templateId: selectedTemplate.id, variables } },
      )
      setMessages((prev) => [...prev, message])
      setTemplateId("")
      setVariablesInput("")
      toast({
        title: "Template sent",
        description: "This re-opens the 24h session window once the contact replies.",
      })
    } catch (err) {
      setSendError(err instanceof ApiError ? err.message : "Could not send the template.")
    } finally {
      setSending(false)
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading conversation"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[600px] rounded-card" />
          <Skeleton className="h-[280px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || conversation === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/whatsapp" label="WhatsApp" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This conversation does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/whatsapp" label="WhatsApp" className="mb-4" />
      <ChannelNotice channel="whatsapp" />

      <DetailGrid
        main={
          <Card className="flex flex-col p-0 md:p-0">
            <header className="flex flex-wrap items-center gap-3 border-b border-border p-4 md:px-6">
              <span
                aria-hidden="true"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-series-3 text-white"
              >
                <Icon className="h-5 w-5">{PAGE_ICONS.chat}</Icon>
              </span>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-[20px] font-semibold tracking-[-0.01em] text-ink-primary">
                  {conversation.contactPhone}
                </h1>
                <p className="text-[13px] text-ink-muted">
                  {windowOpen ? "Session window open" : "Session window closed"}
                </p>
              </div>
              <Badge tone={conversation.status === "open" ? "success" : "secondary"}>
                {conversation.status}
              </Badge>
            </header>

            <div ref={threadRef} className="max-h-[60vh] min-h-[320px] overflow-y-auto p-4 md:px-6">
              {messages.length === 0 ? (
                <EmptyState
                  title="No messages yet"
                  description="Messages you send or receive on this number will appear here."
                />
              ) : (
                <ul className="flex flex-col gap-2.5" aria-label="Message thread">
                  {messages.map((message) => (
                    <MessageBubble key={message.id} message={message} />
                  ))}
                </ul>
              )}
            </div>

            {canSend ? (
              <div className="rounded-b-card border-t border-border p-3 md:p-4">
                {windowOpen ? (
                  <form onSubmit={sendText} className="flex flex-col gap-2">
                    <div className="flex items-end gap-2">
                      <label htmlFor="whatsapp-composer" className="sr-only">
                        Message
                      </label>
                      <TextArea
                        id="whatsapp-composer"
                        value={textBody}
                        onChange={(e) => setTextBody(e.currentTarget.value)}
                        placeholder="Type a message…"
                        rows={1}
                        className="min-h-12 resize-none rounded-[24px] border-transparent bg-surface-2 px-5 py-3 hover:border-transparent"
                      />
                      <Button
                        type="submit"
                        size="icon"
                        aria-label={sending ? "Sending…" : "Send"}
                        disabled={sending || textBody.trim() === ""}
                        className="h-12 w-12 shrink-0"
                      >
                        <Icon className="h-[18px] w-[18px]">{SEND_ICON}</Icon>
                      </Button>
                    </div>
                    {sendError ? <p className="px-2 text-sm text-bad">{sendError}</p> : null}
                  </form>
                ) : (
                  <form
                    onSubmit={sendTemplateMessage}
                    className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4"
                  >
                    <div>
                      <p className="text-sm font-semibold text-ink-primary">
                        24-hour session window closed
                      </p>
                      <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
                        It has been more than 24 hours since this contact last messaged you.
                        WhatsApp only allows an approved template outside that window — free-form
                        text is disabled until they reply again.
                      </p>
                    </div>
                    <label htmlFor="whatsapp-composer" className="sr-only">
                      Free-form message (disabled)
                    </label>
                    <TextArea
                      id="whatsapp-composer"
                      value=""
                      disabled
                      placeholder="Free-form text is disabled outside the 24h session window"
                      rows={1}
                      className="min-h-12 resize-none rounded-[24px] px-5 py-3"
                    />
                    {templates.length === 0 ? (
                      <p className="text-[13px] text-ink-secondary">
                        There are no approved templates for this number yet, so you can write again
                        once this contact replies.
                      </p>
                    ) : (
                      <>
                        <label
                          htmlFor="whatsapp-template"
                          className="text-sm font-semibold text-ink-primary"
                        >
                          Template
                        </label>
                        <Select
                          id="whatsapp-template"
                          value={templateId}
                          onChange={(e) => setTemplateId(e.currentTarget.value)}
                          placeholder="Choose an approved template…"
                          options={templates.map((t) => ({
                            value: t.id,
                            label: `${t.name} (${t.language})`,
                          }))}
                        />
                        {selectedTemplate ? (
                          <p className="rounded-[14px] bg-surface-1 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink-secondary">
                            {selectedTemplate.bodyText}
                          </p>
                        ) : null}
                        {selectedTemplate && selectedTemplate.variableCount > 0 ? (
                          <label
                            htmlFor="whatsapp-template-vars"
                            className="text-sm font-semibold text-ink-primary"
                          >
                            Variables (comma-separated, {selectedTemplate.variableCount} expected)
                          </label>
                        ) : null}
                        {selectedTemplate && selectedTemplate.variableCount > 0 ? (
                          <TextArea
                            id="whatsapp-template-vars"
                            value={variablesInput}
                            onChange={(e) => setVariablesInput(e.currentTarget.value)}
                            rows={1}
                            placeholder="A100, Jane"
                          />
                        ) : null}
                        {sendError ? <p className="text-sm text-bad">{sendError}</p> : null}
                        <div className="flex justify-end">
                          <Button type="submit" disabled={sending || !selectedTemplate}>
                            <Icon className="h-4 w-4">{SEND_ICON}</Icon>
                            {sending ? "Sending…" : "Send template"}
                          </Button>
                        </div>
                      </>
                    )}
                  </form>
                )}
              </div>
            ) : null}
          </Card>
        }
        side={
          <Card aria-labelledby="wa-conversation-title">
            <CardHeader id="wa-conversation-title" title="Conversation" />
            <PropertyList
              items={[
                { label: "Contact", value: conversation.contactPhone },
                {
                  label: "Status",
                  value: <span className="capitalize">{conversation.status}</span>,
                },
                {
                  label: "Session window",
                  value: (
                    <Badge tone={windowOpen ? "success" : "warning"}>
                      {windowOpen ? "Open" : "Closed"}
                    </Badge>
                  ),
                },
                { label: "Last inbound", value: formatTimestamp(conversation.lastInboundAt) },
                { label: "Last outbound", value: formatTimestamp(conversation.lastOutboundAt) },
                {
                  label: "Messages loaded",
                  value: <span className="tabular-nums">{messages.length}</span>,
                },
              ]}
            />
          </Card>
        }
      />
    </div>
  )
}
