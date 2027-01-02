"use client"

import { useParams } from "next/navigation"
import { Badge, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import {
  formatPortalDate,
  getPortalTicket,
  ticketTone,
  type PortalTicket,
} from "../../portal-client"
import { BackLink, Card, CardHeader, Monogram } from "@/components/page"
import { usePortalResource } from "../../use-portal-resource"

/**
 * One of the customer's own tickets.
 *
 * Only public replies are shown, and that is enforced in the API: internal
 * comments are filtered out of the response before it is serialised, and a
 * comment whose visibility cannot be read is treated as internal. A ticket
 * that belongs to somebody else answers 404 here, identically to one that
 * does not exist.
 */
export default function PortalTicketDetailPage() {
  const params = useParams<{ id: string }>()
  const id = params.id ?? ""
  const { data, error, loading, reload } = usePortalResource<PortalTicket>(
    (signal) => getPortalTicket(id, signal),
    [id],
  )

  if (loading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading ticket">
        <Skeleton className="h-8 w-40 rounded-pill" />
        <Skeleton className="h-[132px] w-full rounded-card" />
        <Skeleton className="h-[240px] w-full rounded-card" />
      </div>
    )
  }

  if (error) {
    return (
      <div>
        <BackLink href="/portal/tickets" label="Back to tickets" className="mb-4" />
        <Card>
          <ErrorState message={error} onRetry={reload} />
        </Card>
      </div>
    )
  }

  if (!data)
    return (
      <Card>
        <EmptyState title="That ticket is not available." />
      </Card>
    )

  return (
    <div>
      <BackLink href="/portal/tickets" label="Back to tickets" className="mb-4" />

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[26px] font-light leading-tight tracking-[-0.03em] text-ink-primary md:text-[30px]">
            {data.subject}
          </h1>
          <Badge tone={ticketTone(data.status)}>{data.status}</Badge>
          {data.priority ? <Badge tone="outline">{data.priority} priority</Badge> : null}
        </div>
        <p className="mt-2 text-sm text-ink-muted">
          Opened {formatPortalDate(data.createdAt)} · Updated{" "}
          {formatPortalDate(data.updatedAt ?? data.createdAt)}
        </p>
      </Card>

      <Card aria-label="Conversation">
        <CardHeader title="Conversation" />
        {data.comments.length === 0 ? (
          <EmptyState
            title="No replies yet"
            description="You will see our replies here as soon as we respond."
          />
        ) : (
          <ol className="flex flex-col gap-3">
            {data.comments.map((comment) => {
              const mine = comment.authorKind === "customer"
              const author = mine ? "You" : (comment.authorName ?? "Support")
              return (
                <li key={comment.id} className="flex gap-3">
                  <Monogram name={author} size="sm" />
                  <div
                    className={
                      mine
                        ? "min-w-0 flex-1 rounded-[16px] bg-surface-2 p-4"
                        : "min-w-0 flex-1 rounded-[16px] border border-border p-4"
                    }
                  >
                    <p className="text-sm font-semibold text-ink-primary">
                      {author}
                      <span className="ml-2 font-normal text-ink-muted">
                        {formatPortalDate(comment.createdAt)}
                      </span>
                    </p>
                    <p className="mt-2 whitespace-pre-line text-sm text-ink-primary">
                      {comment.body}
                    </p>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </Card>
    </div>
  )
}
