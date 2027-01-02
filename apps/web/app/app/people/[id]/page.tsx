"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextArea,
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
import { RecordFiles } from "@/components/files/record-files"
import { displayName, type PersonDetail } from "../types"
import { toWhatsAppLink } from "../whatsapp-link"

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]

/**
 * Person detail — the reference record page (docs/design/DASHBOARD-REDESIGN.md §4):
 * a hero card (monogram, RecordHeader, quick actions), then a main column
 * (tabbed details / activity) beside a side column of facts.
 */
export default function PersonDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [person, setPerson] = useState<PersonDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [status, setStatus] = useState("active")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<PersonDetail>(`/api/v1/people/${id}`)
      setPerson(data)
      setTitle(data.title ?? "")
      setStatus(data.status)
      setNotes(data.notes ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this person.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<PersonDetail>(`/api/v1/people/${id}`, {
        method: "PATCH",
        body: {
          title: title.trim() === "" ? null : title.trim(),
          status,
          notes: notes.trim() === "" ? null : notes.trim(),
        },
      })
      setPerson(updated)
      toast({ title: "Person updated" })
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
      await apiFetch(`/api/v1/people/${id}`, { method: "DELETE" })
      toast({ title: "Person deleted", description: "It can be restored from trash." })
      router.push("/app/people")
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
        aria-label="Loading person"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[360px] rounded-card" />
          <Skeleton className="h-[360px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || person === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/people" label="People" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This person does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const primaryEmail = person.emails.find((e) => e.isPrimary) ?? person.emails[0]
  const primaryPhone = person.phones.find((p) => p.isPrimary) ?? person.phones[0]
  const whatsappLink = primaryPhone ? toWhatsAppLink(primaryPhone.phone) : null
  const name = displayName(person)

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/people" label="People" className="mb-4" />

      <RecordHero
        name={name}
        actions={
          <>
            {primaryPhone ? (
              <QuickAction
                label="Call"
                icon={PAGE_ICONS.phone}
                href={`tel:${primaryPhone.phone}`}
              />
            ) : null}
            {primaryEmail ? (
              <QuickAction
                label="Email"
                icon={PAGE_ICONS.mail}
                href={`mailto:${primaryEmail.email}`}
              />
            ) : null}
            {whatsappLink ? (
              <QuickAction label="WhatsApp" icon={PAGE_ICONS.chat} href={whatsappLink} external />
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
          title={name}
          subtitle={person.title ?? "No job title yet"}
          status={{
            label: person.status,
            tone: person.status === "active" ? "success" : "secondary",
          }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Person sections"
              items={[
                {
                  value: "overview",
                  label: "Details",
                  content: (
                    <form onSubmit={save} className="flex flex-col gap-4 pt-1">
                      <fieldset disabled={!canUpdate} className="contents">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Job title" htmlFor="person-title">
                            <TextField
                              id="person-title"
                              value={title}
                              onChange={(e) => setTitle(e.currentTarget.value)}
                              placeholder="e.g. Head of Procurement"
                            />
                          </Field>
                          <Field label="Status" htmlFor="person-status">
                            <Select
                              id="person-status"
                              value={status}
                              onChange={(e) => setStatus(e.currentTarget.value)}
                              options={STATUS_OPTIONS}
                            />
                          </Field>
                        </div>
                        <Field
                          label="Notes"
                          htmlFor="person-notes"
                          hint="Context worth remembering."
                        >
                          <TextArea
                            id="person-notes"
                            rows={6}
                            value={notes}
                            onChange={(e) => setNotes(e.currentTarget.value)}
                          />
                        </Field>
                        <div>
                          <Button
                            type="submit"
                            disabled={saving || !canUpdate}
                            title={access.reason("update") ?? undefined}
                          >
                            {saving ? "Saving…" : "Save changes"}
                          </Button>
                        </div>
                      </fieldset>
                    </form>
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
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(person.updatedAt).toLocaleString(),
                            dateTime: person.updatedAt,
                            body: "Person last updated.",
                          },
                          {
                            id: "created",
                            actor: "System",
                            timestamp: new Date(person.createdAt).toLocaleString(),
                            dateTime: person.createdAt,
                            body: "Person created.",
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
            <Card aria-labelledby="contact-title">
              <CardHeader id="contact-title" title="Contact" />
              {person.emails.length === 0 && person.phones.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No email or phone yet. Add one when you edit this person.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {[
                    ...person.emails.map((e) => ({
                      id: e.id,
                      label: e.label ?? "Email",
                      value: e.email,
                      href: `mailto:${e.email}`,
                      primary: e.isPrimary,
                      icon: PAGE_ICONS.mail,
                    })),
                    ...person.phones.map((p) => ({
                      id: p.id,
                      label: p.label ?? "Phone",
                      value: p.phone,
                      href: `tel:${p.phone}`,
                      primary: p.isPrimary,
                      icon: PAGE_ICONS.phone,
                    })),
                  ].map((c) => (
                    <li key={c.id}>
                      <a
                        href={c.href}
                        className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-1 text-ink-primary">
                          <Icon className="h-4 w-4">{c.icon}</Icon>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12px] capitalize text-ink-muted">
                            {c.label}
                          </span>
                          <span className="block truncate text-sm font-semibold text-ink-primary">
                            {c.value}
                          </span>
                        </span>
                        {c.primary ? <Badge tone="secondary">Primary</Badge> : null}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <RecordFiles subjectType="person" subjectId={id} />
            <Card aria-labelledby="about-title">
              <CardHeader id="about-title" title="About" />
              <PropertyList
                items={[
                  { label: "Status", value: <span className="capitalize">{person.status}</span> },
                  {
                    label: "Preferred channel",
                    value: person.preferredChannel ? (
                      <span className="capitalize">{person.preferredChannel}</span>
                    ) : null,
                  },
                  { label: "Created", value: new Date(person.createdAt).toLocaleDateString() },
                  { label: "Last updated", value: new Date(person.updatedAt).toLocaleDateString() },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${name}?`}
        description="The person moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
