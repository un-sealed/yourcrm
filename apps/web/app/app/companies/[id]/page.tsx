"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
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
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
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
import { RecordFiles } from "@/components/files/record-files"
import type { CompanyDetail, CompanyPerson } from "../types"

const GLOBE_ICON = (
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  </>
)

const PEOPLE_ICON = (
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" />
  </>
)

const PIN_ICON = (
  <>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </>
)

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]

type PeopleListResponse = {
  data: CompanyPerson[]
  pagination: { nextCursor: string | null; limit: number }
}

function formatAddress(a: CompanyDetail["addresses"][number]): string {
  return [a.line1, a.city, a.region, a.postalCode, a.country]
    .filter((part) => part !== null && part !== "")
    .join(", ")
}

/** Company detail: hero, tabbed overview/people/timeline beside facts, locations and children. */
export default function CompanyDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [company, setCompany] = useState<CompanyDetail | null>(null)
  const [people, setPeople] = useState<CompanyPerson[]>([])
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [industry, setIndustry] = useState("")
  const [size, setSize] = useState("")
  const [domain, setDomain] = useState("")
  const [website, setWebsite] = useState("")
  const [status, setStatus] = useState("active")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<CompanyDetail>(`/api/v1/companies/${id}`)
      setCompany(data)
      setIndustry(data.industry ?? "")
      setSize(data.size ?? "")
      setDomain(data.domain ?? "")
      setWebsite(data.website ?? "")
      setStatus(data.status)
      setDescription(data.description ?? "")
      // People-at-company list, read via the People API: the P0 people search
      // has no company filter, so fetch a page and keep this company's rows.
      try {
        const res = await apiFetchRaw<PeopleListResponse>("/api/v1/people?limit=200")
        setPeople(res.data.filter((p) => p.companyId === data.id))
      } catch {
        setPeople([])
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this company.")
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
      const updated = await apiFetch<CompanyDetail>(`/api/v1/companies/${id}`, {
        method: "PATCH",
        body: {
          industry: industry.trim() === "" ? null : industry.trim(),
          size: size.trim() === "" ? null : size.trim(),
          domain: domain.trim() === "" ? null : domain.trim(),
          website: website.trim() === "" ? null : website.trim(),
          status,
          description: description.trim() === "" ? null : description.trim(),
        },
      })
      setCompany(updated)
      toast({ title: "Company updated" })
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
      await apiFetch(`/api/v1/companies/${id}`, { method: "DELETE" })
      toast({ title: "Company deleted", description: "It can be restored from trash." })
      router.push("/app/companies")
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
        aria-label="Loading company"
      >
        <Skeleton className="h-8 w-32 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[420px] rounded-card" />
          <Skeleton className="h-[420px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || company === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/companies" label="Companies" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This company does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const primaryAddress = company.addresses.find((a) => a.isPrimary) ?? company.addresses[0]

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/companies" label="Companies" className="mb-4" />

      <RecordHero
        name={company.name}
        actions={
          <>
            {company.website ? (
              <QuickAction label="Website" icon={GLOBE_ICON} href={company.website} external />
            ) : null}
            <QuickAction
              label="People"
              icon={PEOPLE_ICON}
              tone="plain"
              onClick={() => setTab("people")}
            />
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
          title={company.name}
          subtitle={company.industry ?? "No industry"}
          status={{
            label: company.status,
            tone: company.status === "active" ? "success" : "secondary",
          }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Company sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <form
                      onSubmit={save}
                      aria-label="Edit company"
                      className="flex flex-col gap-4 pt-1"
                    >
                      <fieldset disabled={!canUpdate} className="contents">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Domain" htmlFor="company-domain">
                            <TextField
                              id="company-domain"
                              value={domain}
                              onChange={(e) => setDomain(e.currentTarget.value)}
                              placeholder="acme.com"
                            />
                          </Field>
                          <Field label="Website" htmlFor="company-website">
                            <TextField
                              id="company-website"
                              type="url"
                              value={website}
                              onChange={(e) => setWebsite(e.currentTarget.value)}
                              placeholder="https://acme.com"
                            />
                          </Field>
                          <Field label="Industry" htmlFor="company-industry">
                            <TextField
                              id="company-industry"
                              value={industry}
                              onChange={(e) => setIndustry(e.currentTarget.value)}
                              placeholder="Software"
                            />
                          </Field>
                          <Field label="Size" htmlFor="company-size">
                            <TextField
                              id="company-size"
                              value={size}
                              onChange={(e) => setSize(e.currentTarget.value)}
                              placeholder="51-200"
                            />
                          </Field>
                        </div>
                        <Field label="Status" htmlFor="company-status">
                          <Select
                            id="company-status"
                            value={status}
                            onChange={(e) => setStatus(e.currentTarget.value)}
                            options={STATUS_OPTIONS}
                          />
                        </Field>
                        <Field label="Description" htmlFor="company-description">
                          <TextArea
                            id="company-description"
                            rows={5}
                            value={description}
                            onChange={(e) => setDescription(e.currentTarget.value)}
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
                  value: "people",
                  label: "People",
                  content: (
                    <div className="pt-1">
                      {people.length === 0 ? (
                        <EmptyState
                          title="No people at this company yet"
                          description="Contacts linked to this account appear here."
                        />
                      ) : (
                        <ul className="flex flex-col gap-2">
                          {people.map((person) => {
                            const personName = [person.firstName, person.lastName]
                              .filter((part) => part !== null && part !== "")
                              .join(" ")
                            return (
                              <li key={person.id}>
                                <Link
                                  href={`/app/people/${person.id}`}
                                  className="group flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                                >
                                  <Monogram name={personName} size="sm" />
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-semibold text-ink-primary group-hover:underline">
                                      {personName}
                                    </span>
                                    {person.title ? (
                                      <span className="block truncate text-[12px] text-ink-muted">
                                        {person.title}
                                      </span>
                                    ) : null}
                                  </span>
                                  <Icon className="h-4 w-4 text-ink-muted">
                                    {PAGE_ICONS.arrowRight}
                                  </Icon>
                                </Link>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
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
                            timestamp: new Date(company.createdAt).toLocaleString(),
                            dateTime: company.createdAt,
                            body: "Company created.",
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(company.updatedAt).toLocaleString(),
                            dateTime: company.updatedAt,
                            body: "Company last updated.",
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
            <Card aria-labelledby="company-properties-title">
              <CardHeader id="company-properties-title" title="Properties" />
              <PropertyList
                items={[
                  { label: "Domain", value: company.domain },
                  { label: "Industry", value: company.industry },
                  { label: "Size", value: company.size },
                  {
                    label: "Website",
                    value: company.website ? (
                      <a
                        href={company.website}
                        target="_blank"
                        rel="noreferrer"
                        className="text-ink-primary underline-offset-2 hover:underline"
                      >
                        {company.website}
                      </a>
                    ) : null,
                  },
                  {
                    label: "Status",
                    value: <span className="capitalize">{company.status}</span>,
                  },
                  { label: "Created", value: new Date(company.createdAt).toLocaleDateString() },
                ]}
              />
              {company.description ? (
                <div className="mt-4 rounded-[16px] bg-surface-2 p-4">
                  <h3 className="text-[12px] font-semibold text-ink-muted">Description</h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">
                    {company.description}
                  </p>
                </div>
              ) : null}
            </Card>

            <RecordFiles subjectType="company" subjectId={id} />
            <Card aria-labelledby="company-locations-title">
              <CardHeader id="company-locations-title" title="Locations" />
              {company.addresses.length === 0 ? (
                <EmptyState
                  className="py-6"
                  title="No locations"
                  description="Add an address when you create or edit this company."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {company.addresses.map((address) => (
                    <li
                      key={address.id}
                      className="flex items-start gap-3 rounded-[16px] bg-surface-2 p-3"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-1 text-ink-primary">
                        <Icon className="h-4 w-4">{PIN_ICON}</Icon>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12px] capitalize text-ink-muted">
                          {address.label ?? "Address"}
                        </span>
                        <span className="block text-sm font-semibold text-ink-primary">
                          {formatAddress(address) || "—"}
                        </span>
                      </span>
                      {address.isPrimary ? <Badge tone="secondary">Primary</Badge> : null}
                    </li>
                  ))}
                </ul>
              )}
              {primaryAddress && primaryAddress.city ? (
                <p className="mt-3 text-[12px] text-ink-muted">
                  Map hook: {primaryAddress.city}
                  {primaryAddress.country ? `, ${primaryAddress.country}` : ""} — field-sales
                  routing plugs in here.
                </p>
              ) : null}
            </Card>

            <Card aria-labelledby="company-children-title">
              <CardHeader id="company-children-title" title="Child companies" />
              {company.children.length === 0 ? (
                <p className="text-sm text-ink-muted">No child accounts.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {company.children.map((child) => (
                    <li key={child.id}>
                      <Link
                        href={`/app/companies/${child.id}`}
                        className="group flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                      >
                        <Monogram name={child.name} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-primary group-hover:underline">
                          {child.name}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${company.name}?`}
        description="The company moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
