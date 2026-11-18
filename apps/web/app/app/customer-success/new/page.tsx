"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, DatePicker, Field, Select, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { CS_LIFECYCLE_OPTIONS, type CsAccount } from "../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

/** Create-account form: the company and stage first, renewal and owner optional. */
function NewCustomerSuccessAccountForm() {
  const router = useRouter()
  const [companyId, setCompanyId] = useState("")
  const [lifecycleStage, setLifecycleStage] = useState("onboarding")
  const [arr, setArr] = useState("")
  const [renewalDate, setRenewalDate] = useState("")
  const [ownerId, setOwnerId] = useState("")
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty = companyId !== "" || arr !== "" || renewalDate !== "" || ownerId !== ""
  useUnsavedGuard(dirty && !saving)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (companyId.trim() === "") {
      setFieldError("Company is required.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const account = await apiFetch<CsAccount>("/api/v1/customer-success/accounts", {
        method: "POST",
        body: {
          companyId: companyId.trim(),
          lifecycleStage,
          ...(arr.trim() === "" ? {} : { arr: Number(arr) }),
          ...(renewalDate.trim() === "" ? {} : { renewalDate }),
          ...(ownerId.trim() === "" ? {} : { ownerId: ownerId.trim() }),
        },
      })
      toast({ title: "Account created" })
      router.push(`/app/customer-success/${account.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the account.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/customer-success", label: "Customer success" }}
        title="New customer success account"
        description="Start tracking health and renewals for a customer. Only the company is required."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection
            title="Account"
            description="The company this account tracks and where it is in its lifecycle."
          >
            <Field label="Company ID" htmlFor="company-id" required error={fieldError}>
              <TextField
                id="company-id"
                value={companyId}
                onChange={(e) => setCompanyId(e.currentTarget.value)}
                placeholder="Company record id"
                required
                invalid={fieldError !== null && companyId.trim() === ""}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Lifecycle stage" htmlFor="lifecycle-stage">
                <Select
                  id="lifecycle-stage"
                  value={lifecycleStage}
                  onChange={(e) => setLifecycleStage(e.currentTarget.value)}
                  options={CS_LIFECYCLE_OPTIONS}
                />
              </Field>
              <Field label="ARR" htmlFor="arr">
                <TextField
                  id="arr"
                  type="number"
                  min="0"
                  step="0.01"
                  value={arr}
                  onChange={(e) => setArr(e.currentTarget.value)}
                  placeholder="120000"
                />
              </Field>
            </div>
          </FormSection>
          <FormSection
            title="Renewal & owner"
            description="When the contract renews and which CSM looks after it. Optional."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Renewal date" htmlFor="renewal-date">
                <DatePicker
                  id="renewal-date"
                  value={renewalDate}
                  onChange={(e) => setRenewalDate(e.currentTarget.value)}
                />
              </Field>
              <Field label="Owner (CSM) ID" htmlFor="owner-id">
                <TextField
                  id="owner-id"
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.currentTarget.value)}
                  placeholder="User id"
                />
              </Field>
            </div>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push("/app/customer-success")}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create account"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewCustomerSuccessAccountPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New account" eyebrow="Service">
      <NewCustomerSuccessAccountForm />
    </RequireWorkspaceAccess>
  )
}
