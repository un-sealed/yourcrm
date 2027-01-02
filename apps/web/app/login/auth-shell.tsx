import Link from "next/link"
import { BrandMark } from "@/components/brand-mark"

const HEADLINE = (
  <>
    Every customer.
    <br />
    <span className="font-semibold">One calm place.</span>
  </>
)

const POINTS = [
  "Pipeline, inbox and tasks in one workspace",
  "Wax, an AI assistant that proposes — you approve",
  "Your data stays private and secure",
]

/**
 * Split layout shared by the pages around signing in ("Ink & Volt"): a night
 * hero panel on the left (brand, a large light headline, volt glow, a few
 * value lines) and the form card on the right. Below `lg` the hero folds away
 * and only the brand row + form remain.
 *
 * Pure presentation — the pages own every field, request and message.
 */
export function AuthShell({
  headline = HEADLINE,
  points = POINTS,
  children,
}: {
  headline?: React.ReactNode
  points?: string[]
  children: React.ReactNode
}) {
  return (
    <div className="flex min-h-dvh gap-4 bg-page p-3 md:p-4">
      <aside className="relative hidden w-[46%] max-w-[680px] flex-col overflow-hidden rounded-card bg-night p-10 text-night-ink ring-1 ring-inset ring-night-border lg:flex xl:p-12">
        {/* Volt light pooling under the panel + concentric rings — decorative. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-48 -left-24 h-[26rem] w-[36rem] rounded-full bg-volt opacity-25 blur-3xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-28 -top-28 h-80 w-80 rounded-full border border-white/[0.06]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full border border-white/[0.06]"
        />

        <Link
          href="/"
          className="relative flex w-fit items-center gap-3 rounded-pill focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt"
        >
          <BrandMark className="h-10 w-10" />
          <span className="text-[17px] font-semibold tracking-[-0.01em]">Unsealed CRM</span>
        </Link>

        <div className="relative mt-auto">
          <p className="text-[44px] font-light leading-[1.05] tracking-[-0.035em] xl:text-[54px]">
            {headline}
          </p>
          <ul className="mt-8 flex flex-col gap-3">
            {points.map((point) => (
              <li key={point} className="flex items-start gap-3 text-[15px] text-night-ink-muted">
                <span
                  aria-hidden="true"
                  className="mt-[7px] h-2 w-2 shrink-0 rounded-full bg-volt"
                />
                {point}
              </li>
            ))}
          </ul>
          <p className="mt-10 text-[12px] text-night-ink-muted">
            Fully hosted · Private by design · Your data stays yours
          </p>
        </div>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center px-1 py-8 sm:px-6">
        <Link
          href="/"
          className="mb-6 flex items-center gap-2.5 rounded-pill focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong lg:hidden"
        >
          <BrandMark className="h-9 w-9" />
          <span className="text-[16px] font-semibold text-ink-primary">Unsealed CRM</span>
        </Link>
        <div className="w-full max-w-[440px] rounded-card bg-surface-1 p-6 shadow-card sm:p-8">
          {children}
        </div>
      </main>
    </div>
  )
}

/** Title of the card, with a line or two under it. */
export function AuthHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <>
      <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-primary">
        {title}
      </h1>
      {children ? <div className="mt-1.5 text-sm text-ink-secondary">{children}</div> : null}
    </>
  )
}

/** The line at the foot of the card that leads to another page. */
export function AuthFooter({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-6 border-t border-border pt-5 text-center text-sm text-ink-secondary">
      {children}
    </p>
  )
}

export const authLinkClass = "font-semibold text-ink-primary underline-offset-4 hover:underline"

/** Inline form error, `role="alert"`, matching the admin notice style. */
export function AuthError({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad">
      {children}
    </p>
  )
}
