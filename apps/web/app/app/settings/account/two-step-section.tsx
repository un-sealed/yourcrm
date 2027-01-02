"use client"

import { useState, type FormEvent } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Badge, Button, Field, TextField } from "@unsealed-crm/ui"
import { CopyButton } from "@/components/copy-button"
import { FormSection } from "@/components/page"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { apiFetch } from "@/lib/api-client"
import { problemText } from "@/lib/problem-text"
import { CodeBlock, Notice } from "../admin-kit"
import { ACCOUNT_KEY, type Account } from "./account-data"
import { QrCode } from "./qr-code"

/**
 * Two-step sign-in (spec 04): a code from an app on the phone, on top of the password.
 *
 * It counts only after the first code from the app was right. Otherwise somebody whose app did
 * not take the key would be locked out the next time they sign in.
 */

type Setup = { secret: string; url: string }

type Step =
  | { at: "overview" }
  | { at: "password" }
  | { at: "app"; setup: Setup }
  | { at: "codes"; codes: string[] }
  | { at: "renew" }
  | { at: "turn_off" }

const OVERVIEW: Step = { at: "overview" }

export function TwoStepSection({ account }: { account: Account }) {
  const client = useQueryClient()
  const [step, setStep] = useState<Step>(OVERVIEW)
  // Nobody can see these codes again.
  useUnsavedGuard(step.at === "codes")

  const reload = () => client.invalidateQueries({ queryKey: ACCOUNT_KEY })
  const showCodes = ({ recoveryCodes }: { recoveryCodes: string[] }) => {
    setStep({ at: "codes", codes: recoveryCodes })
    void reload()
  }
  const back = () => setStep(OVERVIEW)

  return (
    <FormSection
      title="Two-step sign-in"
      description="Also asks for a code from an app on your phone. A stolen password alone is then not enough."
    >
      {step.at === "overview" ? <Overview account={account} onStep={setStep} /> : null}
      {step.at === "password" ? (
        <CheckForm
          key="password"
          asks={["password"]}
          note="First, your password."
          submitLabel="Continue"
          onCancel={back}
          send={({ password }) =>
            apiFetch<Setup>("/api/v1/auth/two-step/start", { method: "POST", body: { password } })
          }
          onDone={(setup) => setStep({ at: "app", setup })}
        />
      ) : null}
      {step.at === "app" ? (
        <>
          <ScanCode setup={step.setup} />
          <CheckForm
            key="app"
            asks={["code"]}
            note="Then type the 6-digit code the app shows."
            submitLabel="Turn on"
            onCancel={back}
            send={({ code }) =>
              apiFetch<{ recoveryCodes: string[] }>("/api/v1/auth/two-step/confirm", {
                method: "POST",
                body: { code },
              })
            }
            onDone={showCodes}
          />
        </>
      ) : null}
      {step.at === "codes" ? <RecoveryCodes codes={step.codes} onDone={back} /> : null}
      {step.at === "renew" ? (
        <CheckForm
          key="renew"
          asks={["password", "code"]}
          note="You get ten new recovery codes. The old ones stop working."
          submitLabel="Get new codes"
          onCancel={back}
          send={(body) =>
            apiFetch<{ recoveryCodes: string[] }>("/api/v1/auth/two-step/recovery-codes", {
              method: "POST",
              body,
            })
          }
          onDone={showCodes}
        />
      ) : null}
      {step.at === "turn_off" ? (
        <CheckForm
          key="turn_off"
          asks={["password", "code"]}
          note="Your password alone will be enough to sign in."
          submitLabel="Turn off"
          danger
          onCancel={back}
          send={(body) => apiFetch("/api/v1/auth/two-step/turn-off", { method: "POST", body })}
          onDone={() => {
            void reload()
            back()
          }}
        />
      ) : null}
    </FormSection>
  )
}

function Overview({ account, onStep }: { account: Account; onStep: (step: Step) => void }) {
  const { on, recoveryCodesLeft } = account.twoStep
  if (!on) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone="secondary">Off</Badge>
        <Button variant="outline" onClick={() => onStep({ at: "password" })}>
          Turn on
        </Button>
      </div>
    )
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm text-ink-secondary">
        <Badge tone="success">On</Badge>
        {recoveryCodesLeft === 1
          ? "1 recovery code left."
          : `${recoveryCodesLeft} recovery codes left.`}
      </div>
      {recoveryCodesLeft <= 3 ? (
        <Notice tone="info">
          Get new recovery codes before you run out. Without one you can&rsquo;t sign in if you lose
          your phone.
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => onStep({ at: "renew" })}>
          New recovery codes
        </Button>
        <Button variant="ghost" onClick={() => onStep({ at: "turn_off" })}>
          Turn off
        </Button>
      </div>
    </>
  )
}

function ScanCode({ setup }: { setup: Setup }) {
  return (
    <div className="flex flex-col gap-5 sm:flex-row">
      <QrCode text={setup.url} label="QR code for your authenticator app" />
      <div className="flex min-w-0 flex-col items-start gap-3 text-sm text-ink-secondary">
        <p>
          Open an authenticator app on your phone, for example Google Authenticator or 1Password,
          and scan this picture.
        </p>
        {/* Nobody can scan the phone they are holding. */}
        <a
          href={setup.url}
          className="font-semibold text-ink-primary underline-offset-4 hover:underline sm:hidden"
        >
          The app is on this phone? Open it
        </a>
        <p>You can&rsquo;t scan it? Type this key into the app instead:</p>
        <CodeBlock className="w-full whitespace-pre-wrap p-3 text-[13px]">
          {setup.secret.match(/.{1,4}/g)?.join(" ")}
        </CodeBlock>
        <CopyButton text={setup.secret} label="Copy key" />
      </div>
    </div>
  )
}

const CODES_FILE = "unsealed-crm-recovery-codes.txt"

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join("\n")

  function download(): void {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }))
    const link = document.createElement("a")
    link.href = url
    link.download = CODES_FILE
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <Notice tone="success">Save these recovery codes now. We can&rsquo;t show them again.</Notice>
      <p className="text-sm text-ink-secondary">
        Each one signs you in once when you don&rsquo;t have your phone. Keep them somewhere safe,
        for example in your password manager.
      </p>
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-[16px] bg-surface-2 p-4 font-mono text-[13px] text-ink-primary sm:grid-cols-2"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} label="Copy all" />
        <Button size="sm" variant="outline" onClick={download}>
          Download
        </Button>
        <Button size="sm" onClick={onDone}>
          I saved them
        </Button>
      </div>
    </div>
  )
}

type Answers = { password: string; code: string }

/** Password, code or both, in front of anything that changes how somebody signs in. */
function CheckForm<Result>({
  asks,
  note,
  submitLabel,
  danger = false,
  send,
  onDone,
  onCancel,
}: {
  asks: (keyof Answers)[]
  note: string
  submitLabel: string
  danger?: boolean
  send: (answers: Answers) => Promise<Result>
  onDone: (result: Result) => void
  onCancel: () => void
}) {
  const [answers, setAnswers] = useState<Answers>({ password: "", code: "" })
  const check = useMutation({ mutationFn: () => send(answers), onSuccess: onDone })
  const set = (field: keyof Answers) => (e: React.ChangeEvent<HTMLInputElement>) => {
    // Read now: React may run the update after the event is over.
    const { value } = e.target
    setAnswers((before) => ({ ...before, [field]: value }))
  }
  return (
    <form
      className="flex max-w-md flex-col gap-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        check.mutate()
      }}
    >
      <p className="text-sm text-ink-secondary">{note}</p>
      {asks.includes("password") ? (
        <Field label="Your password" htmlFor="two-step-password">
          <TextField
            id="two-step-password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={answers.password}
            onChange={set("password")}
          />
        </Field>
      ) : null}
      {asks.includes("code") ? (
        <Field
          label="Code"
          htmlFor="two-step-code"
          hint={asks.includes("password") ? "From your app, or a recovery code." : undefined}
        >
          <TextField
            id="two-step-code"
            inputMode={asks.includes("password") ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoFocus={!asks.includes("password")}
            required
            minLength={6}
            value={answers.code}
            onChange={set("code")}
          />
        </Field>
      ) : null}
      {check.isError ? <Notice tone="error">{problemText(check.error)}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant={danger ? "destructive" : "default"}
          disabled={check.isPending}
        >
          {check.isPending ? "Checking…" : submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
