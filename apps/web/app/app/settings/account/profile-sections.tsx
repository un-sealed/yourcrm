"use client"

import { useState, type FormEvent } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Badge, Button, Field, TextField, toast } from "@unsealed-crm/ui"
import { FormSection } from "@/components/page"
import { apiFetch } from "@/lib/api-client"
import { problemText } from "@/lib/problem-text"
import { CURRENT_USER_KEY, useCurrentUser } from "@/lib/use-me"
import { Notice } from "../admin-kit"
import { ACCOUNT_KEY, DEVICES_KEY, type Account } from "./account-data"

/** Name, address and password. Each is saved on its own, so one mistake blocks nothing else. */

const formClass = "flex max-w-md flex-col gap-4"

export function NameSection({ account }: { account: Account }) {
  const client = useQueryClient()
  const [name, setName] = useState(account.name ?? "")
  const save = useMutation({
    mutationFn: () =>
      apiFetch<Account>("/api/v1/auth/account", { method: "PATCH", body: { name: name.trim() } }),
    onSuccess: (saved) => {
      client.setQueryData(ACCOUNT_KEY, saved)
      void client.invalidateQueries({ queryKey: CURRENT_USER_KEY })
      toast({ title: "Name saved", tone: "success" })
    },
  })
  const unchanged = name.trim() === "" || name.trim() === account.name
  return (
    <FormSection title="Name" description="How you appear to your team.">
      <form
        className={formClass}
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <Field
          label="Your name"
          htmlFor="account-name"
          error={save.isError ? problemText(save.error) : undefined}
        >
          <TextField
            id="account-name"
            autoComplete="name"
            required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div>
          <Button type="submit" variant="outline" disabled={save.isPending || unchanged}>
            {save.isPending ? "Saving…" : "Save name"}
          </Button>
        </div>
      </form>
    </FormSection>
  )
}

export function EmailSection({ account }: { account: Account }) {
  const client = useQueryClient()
  const canConfirm = useCurrentUser().data?.needsEmailConfirmation === true
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")

  const reload = () => client.invalidateQueries({ queryKey: ACCOUNT_KEY })
  const change = useMutation({
    mutationFn: () =>
      apiFetch("/api/v1/auth/email/change", {
        method: "POST",
        body: { email: email.trim(), password },
      }),
    onSuccess: () => {
      setEmail("")
      setPassword("")
      return reload()
    },
  })
  const cancel = useMutation({
    mutationFn: () => apiFetch("/api/v1/auth/email/change", { method: "DELETE" }),
    onSuccess: reload,
    onError: (error) =>
      toast({ title: "Nothing was changed", description: problemText(error), tone: "error" }),
  })

  return (
    <FormSection title="Email" description="You sign in with it, and our mails to you go there.">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-ink-primary">{account.email}</span>
        {account.emailVerified ? (
          <Badge tone="success">Confirmed</Badge>
        ) : canConfirm ? (
          <Badge tone="warning">Not confirmed</Badge>
        ) : null}
      </div>
      {account.pendingEmail !== null ? (
        <div className="flex max-w-xl flex-col items-start gap-3 rounded-[16px] bg-surface-2 p-4">
          <p role="status" className="text-sm text-ink-secondary">
            We sent a link to{" "}
            <span className="font-semibold text-ink-primary">{account.pendingEmail}</span>. Your
            address changes when you open it. Until then you sign in with the old one.
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            Keep the old address
          </Button>
        </div>
      ) : null}
      <form
        className={formClass}
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          change.mutate()
        }}
      >
        <Field label="New email" htmlFor="account-email">
          <TextField
            id="account-email"
            type="email"
            autoComplete="off"
            placeholder="you@company.com"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Your password" htmlFor="account-email-password">
          <TextField
            id="account-email-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {change.isError ? <Notice tone="error">{problemText(change.error)}</Notice> : null}
        <div>
          <Button type="submit" variant="outline" disabled={change.isPending}>
            {change.isPending ? "Sending…" : "Change email"}
          </Button>
        </div>
      </form>
    </FormSection>
  )
}

export function PasswordSection({ account }: { account: Account }) {
  const client = useQueryClient()
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const change = useMutation({
    mutationFn: () =>
      apiFetch("/api/v1/auth/password/change", {
        method: "POST",
        body: { currentPassword, newPassword },
      }),
    onSuccess: () => {
      setCurrentPassword("")
      setNewPassword("")
      return client.invalidateQueries({ queryKey: DEVICES_KEY })
    },
  })
  return (
    <FormSection title="Password" description="Changing it signs you out on every other device.">
      <form
        className={formClass}
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          change.mutate()
        }}
      >
        {/* Tells a password manager which account this is about. */}
        <input type="email" autoComplete="username" value={account.email} readOnly hidden />
        <Field label="Current password" htmlFor="account-current-password">
          <TextField
            id="account-current-password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </Field>
        <Field label="New password" htmlFor="account-new-password">
          <TextField
            id="account-new-password"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            required
            minLength={8}
            maxLength={256}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </Field>
        {change.isError ? <Notice tone="error">{problemText(change.error)}</Notice> : null}
        {change.isSuccess ? (
          <Notice tone="success">
            Your password is changed. You are signed out on every other device.
          </Notice>
        ) : null}
        <div>
          <Button type="submit" variant="outline" disabled={change.isPending}>
            {change.isPending ? "Saving…" : "Change password"}
          </Button>
        </div>
      </form>
    </FormSection>
  )
}
