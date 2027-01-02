"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { ApiError, apiFetch } from "@/lib/api-client"
import type { Company } from "../types"

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]

export default function NewCompanyPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New company" eyebrow="Companies">
      <NewCompanyForm />
    </RequireWorkspaceAccess>
  )
}

/** Create-company form: identity, profile and about sections in one form card. */
function NewCompanyForm() {
  const router = useRouter()
  const [name, setName] = useState("")
  const [domain, setDomain] = useState("")
  const [website, setWebsite] = useState("")
  const [industry, setIndustry] = useState("")
  const [size, setSize] = useState("")
  const [status, setStatus] = useState("active")
  const [description, setDescription] = useState("")
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty =
    name !== "" ||
    domain !== "" ||
    website !== "" ||
    industry !== "" ||
    size !== "" ||
    description !== ""
  useUnsavedGuard(dirty && !saving)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim() === "") {
      setFieldError("Company name is required.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const company = await apiFetch<Company>("/api/v1/companies", {
        method: "POST",
        body: {
          name: name.trim(),
          ...(domain.trim() === "" ? {} : { domain: domain.trim() }),
          ...(website.trim() === "" ? {} : { website: website.trim() }),
          ...(industry.trim() === "" ? {} : { industry: industry.trim() }),
          ...(size.trim() === "" ? {} : { size: size.trim() }),
          status,
          ...(description.trim() === "" ? {} : { description: description.trim() }),
        },
      })
      toast({ title: "Company created", description: `${name.trim()} was added.` })
      router.push(`/app/companies/${company.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the company.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/companies", label: "Companies" }}
        title="New company"
        description="Add an account you sell to. Only a name is required."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection
            title="Identity"
            description="How this company shows up across Unsealed CRM."
          >
            <Field label="Company name" htmlFor="name" required error={fieldError}>
              <TextField
                id="name"
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
                placeholder="Acme Inc."
                required
                invalid={fieldError !== null && name.trim() === ""}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Domain" htmlFor="domain">
                <TextField
                  id="domain"
                  value={domain}
                  onChange={(e) => setDomain(e.currentTarget.value)}
                  placeholder="acme.com"
                />
              </Field>
              <Field label="Website" htmlFor="website">
                <TextField
                  id="website"
                  type="url"
                  value={website}
                  onChange={(e) => setWebsite(e.currentTarget.value)}
                  placeholder="https://acme.com"
                />
              </Field>
            </div>
          </FormSection>
          <FormSection title="Profile" description="Firmographics used for segmenting and filters.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Industry" htmlFor="industry">
                <TextField
                  id="industry"
                  value={industry}
                  onChange={(e) => setIndustry(e.currentTarget.value)}
                  placeholder="Software"
                />
              </Field>
              <Field label="Size" htmlFor="size">
                <TextField
                  id="size"
                  value={size}
                  onChange={(e) => setSize(e.currentTarget.value)}
                  placeholder="51-200"
                />
              </Field>
            </div>
            <Field label="Status" htmlFor="status">
              <Select
                id="status"
                value={status}
                onChange={(e) => setStatus(e.currentTarget.value)}
                options={STATUS_OPTIONS}
              />
            </Field>
          </FormSection>
          <FormSection title="About" description="What they do, in a sentence or two. Optional.">
            <Field label="Description" htmlFor="description">
              <TextArea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.currentTarget.value)}
                placeholder="What does this company do…"
              />
            </Field>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/companies")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create company"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}
