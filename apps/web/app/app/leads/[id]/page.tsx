"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Skeleton,
  Tabs,
  TextField,
  Timeline,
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
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import {
  LeadForm,
  formValuesToBody,
  leadToFormValues,
  type LeadFormValues,
} from "../_components/lead-form"
import { displayName, statusTone, type Lead } from "../_components/types"

const CHECK_ICON = <path d="M20 6 9 17l-5-5" />

/** Lead detail: hero with lifecycle actions, tabbed edit/timeline, qualification and contact facts. */
export default function LeadDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [lead, setLead] = useState<Lead | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const [convertOpen, setConvertOpen] = useState(false)
  const [convertSaving, setConvertSaving] = useState(false)
  const [personId, setPersonId] = useState("")
  const [companyId, setCompanyId] = useState("")
  const [dealId, setDealId] = useState("")
  const [actionError, setActionError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<Lead>(`/api/v1/leads/${id}`)
      setLead(data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this lead.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (values: LeadFormValues) => {
    if (values.firstName.trim() === "") {
      setEditError("First name is required.")
      return
    }
    setEditError(null)
    setSaving(true)
    try {
      const updated = await apiFetch<Lead>(`/api/v1/leads/${id}`, {
        method: "PATCH",
        body: formValuesToBody(values),
      })
      setLead(updated)
      toast({ title: "Lead updated" })
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : "Could not update the lead.")
    } finally {
      setSaving(false)
    }
  }

  const qualify = async () => {
    setActionError(null)
    try {
      const updated = await apiFetch<Lead>(`/api/v1/leads/${id}/qualify`, { method: "POST" })
      setLead(updated)
      toast({ title: "Lead qualified" })
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not qualify the lead.")
    }
  }

  const convert = async (e: React.FormEvent) => {
    e.preventDefault()
    setConvertSaving(true)
    try {
      const updated = await apiFetch<Lead>(`/api/v1/leads/${id}/convert`, {
        method: "POST",
        body: {
          ...(personId.trim() === "" ? {} : { personId: personId.trim() }),
          ...(companyId.trim() === "" ? {} : { companyId: companyId.trim() }),
          ...(dealId.trim() === "" ? {} : { dealId: dealId.trim() }),
        },
      })
      setLead(updated)
      setConvertOpen(false)
      toast({ title: "Lead converted" })
    } catch (err) {
      toast({
        title: "Convert failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setConvertSaving(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/leads/${id}`, { method: "DELETE" })
      toast({ title: "Lead deleted", description: "It can be restored from trash." })
      router.push("/app/leads")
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
        aria-label="Loading lead"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[480px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[200px] rounded-card" />
            <Skeleton className="h-[240px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || lead === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/leads" label="Leads" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This lead does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const converted = lead.status === "converted"
  const qualified = lead.status === "qualified"
  const name = displayName(lead)
  const scorePct = Math.max(0, Math.min(100, lead.score))
  const related = [
    { key: "person", label: "Person", id: lead.personId, href: `/app/people/${lead.personId}` },
    {
      key: "company",
      label: "Company",
      id: lead.companyId,
      href: `/app/companies/${lead.companyId}`,
    },
    { key: "deal", label: "Deal", id: lead.dealId, href: `/app/deals/${lead.dealId}` },
  ]

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/leads" label="Leads" className="mb-4" />

      <RecordHero
        name={name}
        actions={
          <>
            {lead.phone ? (
              <QuickAction label="Call" icon={PAGE_ICONS.phone} href={`tel:${lead.phone}`} />
            ) : null}
            {lead.email ? (
              <QuickAction label="Email" icon={PAGE_ICONS.mail} href={`mailto:${lead.email}`} />
            ) : null}
            {!canUpdate || qualified || converted ? null : (
              <QuickAction
                label="Qualify"
                icon={CHECK_ICON}
                tone="plain"
                onClick={() => void qualify()}
              />
            )}
            {!canUpdate || converted ? null : (
              <QuickAction
                label="Convert"
                icon={PAGE_ICONS.arrowUpRight}
                tone="plain"
                onClick={() => setConvertOpen(true)}
              />
            )}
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
          title={name}
          subtitle={lead.companyName ?? lead.title ?? "No company"}
          status={{ label: lead.status, tone: statusTone(lead.status) }}
        />
      </RecordHero>

      {actionError !== null ? (
        <Card className="mb-4">
          <ErrorState message={actionError} onRetry={() => void load()} />
        </Card>
      ) : null}

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Lead sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Edit lead" className="pt-1">
                      <LeadForm
                        key={lead.updatedAt}
                        initial={leadToFormValues(lead)}
                        saving={saving}
                        fieldError={editError}
                        submitLabel="Save changes"
                        onSubmit={(values) => void save(values)}
                        disabledReason={
                          canUpdate ? null : (access.reason("update") ?? "Checking your access…")
                        }
                      />
                    </section>
                  ),
                },
                {
                  value: "activity",
                  label: "Activity",
                  content: (
                    <div className="pt-2">
                      <Timeline
                        items={[
                          {
                            id: "created",
                            actor: "System",
                            timestamp: new Date(lead.createdAt).toLocaleString(),
                            dateTime: lead.createdAt,
                            body: "Lead created.",
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(lead.updatedAt).toLocaleString(),
                            dateTime: lead.updatedAt,
                            body: "Lead last updated.",
                          },
                        ]}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <>
            <Card aria-labelledby="lead-qualification-title">
              <CardHeader
                id="lead-qualification-title"
                title="Qualification"
                action={<Badge tone={statusTone(lead.status)}>{lead.status}</Badge>}
              />
              <div className="flex items-end gap-2">
                <p className="text-[44px] font-light leading-none tracking-[-0.03em] text-ink-primary">
                  {lead.score}
                </p>
                <p className="mb-1 text-[13px] text-ink-muted">/ 100 score</p>
              </div>
              <div
                aria-hidden="true"
                className="hatch relative mt-4 h-2.5 w-full overflow-hidden rounded-pill"
              >
                <span
                  className="absolute inset-y-0 left-0 rounded-pill bg-brand"
                  style={{ width: `${scorePct}%` }}
                />
              </div>
            </Card>

            <Card aria-labelledby="lead-contact-title">
              <CardHeader id="lead-contact-title" title="Contact" />
              <PropertyList
                items={[
                  {
                    label: "Email",
                    value: lead.email ? (
                      <a
                        href={`mailto:${lead.email}`}
                        className="text-ink-primary underline-offset-2 hover:underline"
                      >
                        {lead.email}
                      </a>
                    ) : null,
                  },
                  {
                    label: "Phone",
                    value: lead.phone ? (
                      <a
                        href={`tel:${lead.phone}`}
                        className="text-ink-primary underline-offset-2 hover:underline"
                      >
                        {lead.phone}
                      </a>
                    ) : null,
                  },
                  { label: "Company", value: lead.companyName },
                  { label: "Title", value: lead.title },
                  { label: "Source", value: <span className="capitalize">{lead.source}</span> },
                  { label: "Created", value: new Date(lead.createdAt).toLocaleDateString() },
                ]}
              />
              {lead.notes ? (
                <div className="mt-4 rounded-[16px] bg-surface-2 p-4">
                  <h3 className="text-[12px] font-semibold text-ink-muted">Notes</h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">{lead.notes}</p>
                </div>
              ) : null}
            </Card>

            <Card aria-labelledby="lead-related-title">
              <CardHeader id="lead-related-title" title="Related records" />
              {lead.personId === null && lead.companyId === null && lead.dealId === null ? (
                <EmptyState
                  className="py-6"
                  title="Nothing linked yet"
                  description="Converting this lead stores the linked person, company and deal ids here."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {related.map((r) =>
                    r.id === null ? (
                      <li
                        key={r.key}
                        className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3"
                      >
                        <span className="w-16 shrink-0 text-[12px] text-ink-muted">{r.label}</span>
                        <span className="text-sm text-ink-muted">—</span>
                      </li>
                    ) : (
                      <li key={r.key}>
                        <Link
                          href={r.href}
                          className="group flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                        >
                          <span className="w-16 shrink-0 text-[12px] text-ink-muted">
                            {r.label}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-primary group-hover:underline">
                            {r.id}
                          </span>
                          <Icon className="h-4 w-4 text-ink-muted">{PAGE_ICONS.arrowRight}</Icon>
                        </Link>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </Card>
          </>
        }
      />

      <Dialog
        open={convertOpen}
        onOpenChange={setConvertOpen}
        title={`Convert ${name}?`}
        description="Stores the linked record ids and moves the lead to converted. The actual record wiring lands in a later integration pass."
      >
        <form onSubmit={convert} className="flex flex-col gap-4">
          <Field label="Person id" htmlFor="convert-person">
            <TextField
              id="convert-person"
              value={personId}
              onChange={(e) => setPersonId(e.currentTarget.value)}
              placeholder="Optional"
            />
          </Field>
          <Field label="Company id" htmlFor="convert-company">
            <TextField
              id="convert-company"
              value={companyId}
              onChange={(e) => setCompanyId(e.currentTarget.value)}
              placeholder="Optional"
            />
          </Field>
          <Field label="Deal id" htmlFor="convert-deal">
            <TextField
              id="convert-deal"
              value={dealId}
              onChange={(e) => setDealId(e.currentTarget.value)}
              placeholder="Optional"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setConvertOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={convertSaving}>
              {convertSaving ? "Converting…" : "Convert lead"}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${name}?`}
        description="The lead moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
