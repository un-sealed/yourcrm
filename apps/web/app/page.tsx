"use client"

import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { cn } from "@unsealed-crm/ui"
import { getHealth } from "@/lib/api-client"
import { BrandMark } from "@/components/sidebar"
import { Card, CardHeader, Icon, PAGE_ICONS } from "@/components/page"

/** Marketing/root page with live API connectivity status. */

const pill =
  "inline-flex h-11 items-center gap-2 rounded-pill px-5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page"

const VALUE_POINTS = [
  {
    title: "One workspace",
    body: "People, companies, deals, inbox and tasks — connected, not bolted on.",
  },
  {
    title: "AI that asks first",
    body: "The assistant proposes changes; nothing touches a record until a person approves.",
  },
  {
    title: "Nothing to run",
    body: "Fully hosted and maintained by Unsealed — secure, backed up and always up to date.",
  },
]

export default function HomePage() {
  const health = useQuery({ queryKey: ["health"], queryFn: ({ signal }) => getHealth(signal) })
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col gap-4 p-3 md:p-4">
      <header className="flex items-center justify-between gap-3 rounded-pill bg-surface-1 py-2 pl-2 pr-2 shadow-card">
        <span className="flex items-center gap-2.5">
          <BrandMark className="h-9 w-9" />
          <span className="text-[16px] font-semibold text-ink-primary">Unsealed CRM</span>
        </span>
        <nav aria-label="Account" className="flex items-center gap-1.5">
          <Link href="/login" className={cn(pill, "h-9 px-4 text-ink-primary hover:bg-surface-2")}>
            Log in
          </Link>
          <Link
            href="/signup"
            className={cn(pill, "h-9 bg-brand px-4 text-surface-1 hover:bg-brand-hover")}
          >
            Sign up
          </Link>
        </nav>
      </header>

      <section className="relative overflow-hidden rounded-card bg-night px-6 py-14 text-night-ink ring-1 ring-inset ring-night-border md:px-12 md:py-20">
        {/* Volt glow + rings — decorative. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-52 left-1/4 h-96 w-[40rem] rounded-full bg-volt opacity-25 blur-3xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full border border-white/[0.06]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-14 -top-14 h-56 w-56 rounded-full border border-white/[0.06]"
        />

        <div className="relative max-w-2xl">
          <p className="flex items-center gap-2 text-[14px] text-night-ink-muted">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
            The AI-native CRM, fully hosted.
          </p>
          <h1 className="mt-5 text-[56px] font-light leading-none tracking-[-0.045em] md:text-[88px]">
            Unsealed CRM
          </h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-night-ink-muted">
            Every customer conversation, deal and follow-up in one calm workspace — with an
            assistant that does the busywork and asks before it acts.
          </p>
          <div className="mt-9 flex flex-wrap gap-2">
            <Link
              href="/app/dashboard"
              className={cn(
                pill,
                "bg-volt text-volt-ink hover:bg-volt-hover focus-visible:ring-volt focus-visible:ring-offset-night",
              )}
            >
              Open app
              <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
            </Link>
            <Link
              href="/login"
              className={cn(
                pill,
                "border border-night-border bg-night-2 text-night-ink hover:bg-white/10 focus-visible:ring-offset-night",
              )}
            >
              Sign in
            </Link>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-5" aria-labelledby="api-status-heading">
          <CardHeader
            id="api-status-heading"
            title="API connectivity"
            subtitle={`${apiUrl}/health`}
            action={
              <span
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-pill px-3 text-[12px] font-semibold",
                  health.isPending && "bg-surface-2 text-ink-secondary",
                  health.isError && "bg-bad-soft text-bad",
                  health.data && "bg-good-soft text-good",
                )}
              >
                <span aria-hidden="true">
                  {health.isPending ? "…" : health.isError ? "✕" : "✓"}
                </span>
                {health.isPending ? "Checking" : health.isError ? "Offline" : "Online"}
              </span>
            }
          />
          <div className="text-sm" data-testid="api-status">
            {health.isPending && <p className="text-ink-muted">Checking {apiUrl}/health…</p>}
            {health.isError && (
              <p className="rounded-[16px] bg-bad-soft px-4 py-3 text-bad">
                API unreachable. Start it with `bun run dev` in apps/api.
              </p>
            )}
            {health.data && (
              <>
                <p className="text-ink-secondary">
                  Status: <strong className="text-ink-primary">{health.data.status}</strong> (v
                  {health.data.version})
                </p>
                <ul className="mt-4 flex flex-wrap gap-2" aria-label="Service checks">
                  {Object.entries(health.data.checks).map(([name, check]) => (
                    <li
                      key={name}
                      className="inline-flex h-8 items-center gap-2 rounded-pill bg-surface-2 px-3 text-[12px] text-ink-secondary"
                    >
                      <span
                        aria-hidden="true"
                        className={cn("h-2 w-2 rounded-full", check.ok ? "bg-good" : "bg-bad")}
                      />
                      {name}
                      <span className={cn("font-semibold", check.ok ? "text-good" : "text-bad")}>
                        {check.ok ? "ok" : "down"}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </Card>

        <ul className="grid gap-4 sm:grid-cols-3 lg:col-span-7">
          {VALUE_POINTS.map((point, i) => (
            <li
              key={point.title}
              className={cn(
                "flex flex-col justify-between gap-6 rounded-card p-5 shadow-card",
                i === 0 ? "bg-volt text-volt-ink" : "bg-surface-1 text-ink-primary",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full text-[13px] font-bold tabular-nums",
                  i === 0 ? "bg-volt-hover" : "bg-surface-2",
                )}
              >
                {i + 1}
              </span>
              <div>
                <p className="text-[15px] font-semibold">{point.title}</p>
                <p
                  className={cn(
                    "mt-1 text-[13px] leading-relaxed",
                    i === 0 ? "text-volt-ink opacity-80" : "text-ink-secondary",
                  )}
                >
                  {point.body}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
