"use client"

import { Button, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { CHANNEL_UNKNOWN, channelNotice, type ChannelId } from "@/lib/channels"
import { useChannel } from "@/lib/use-channels"
import { useWorkspaceAccess } from "@/lib/use-me"
import { ActionLink, Card, Icon } from "./page"

const PLUG_ICON = <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z" />

/**
 * Says that a channel cannot send, that it only pretends to (development
 * servers), or that nobody could find out. Renders nothing while it works.
 */
export function ChannelNotice({ channel }: { channel: ChannelId }) {
  const { state, failed, retry } = useChannel(channel)
  const canConnect = useWorkspaceAccess().can("admin")
  if (failed) {
    return (
      <Strip channel={channel} {...CHANNEL_UNKNOWN[channel]}>
        <Button type="button" variant="secondary" onClick={retry}>
          Try again
        </Button>
      </Strip>
    )
  }
  const notice = state ? channelNotice(channel, state, canConnect) : null
  if (!notice) return null
  return (
    <Strip channel={channel} title={notice.title} text={notice.text}>
      {notice.action ? (
        <ActionLink
          href="/app/integrations"
          variant="outline"
          // White on a white card would read as plain text.
          className="h-10 bg-surface-2 shadow-none hover:bg-surface-2"
        >
          {notice.action}
        </ActionLink>
      ) : null}
    </Strip>
  )
}

function Strip({
  channel,
  title,
  text,
  children,
}: {
  channel: ChannelId
  title: string
  text: string
  children: React.ReactNode
}) {
  return (
    <div
      role="status"
      data-testid={`channel-notice-${channel}`}
      className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card bg-surface-1 p-4 shadow-card md:px-5"
    >
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-secondary"
      >
        <Icon className="h-[18px] w-[18px]">{PLUG_ICON}</Icon>
      </span>
      <div className="min-w-[200px] flex-1">
        <p className="text-sm font-semibold text-ink-primary">{title}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-ink-secondary">{text}</p>
      </div>
      {children}
    </div>
  )
}

/**
 * Shows a form that sends only when the channel can deliver. Otherwise the
 * page says why not, before anybody has written a word.
 */
export function RequireChannel({
  channel,
  children,
}: {
  channel: ChannelId
  children: React.ReactNode
}) {
  const access = useChannel(channel)
  const canConnect = useWorkspaceAccess().can("admin")
  if (access.failed) {
    return (
      <Card>
        <ErrorState message="Could not check this connection." onRetry={access.retry} />
      </Card>
    )
  }
  if (access.state === undefined) {
    return <Skeleton className="h-[320px] w-full rounded-card" aria-hidden="true" />
  }
  if (access.state.available) {
    return (
      <>
        <ChannelNotice channel={channel} />
        {children}
      </>
    )
  }
  const notice = channelNotice(channel, access.state, canConnect)
  return (
    <Card data-testid={`channel-unavailable-${channel}`}>
      <EmptyState
        icon={<Icon className="h-6 w-6">{PLUG_ICON}</Icon>}
        title={notice?.title ?? ""}
        description={notice?.text ?? ""}
        action={
          notice?.action ? (
            <ActionLink href="/app/integrations">{notice.action}</ActionLink>
          ) : undefined
        }
      />
    </Card>
  )
}
