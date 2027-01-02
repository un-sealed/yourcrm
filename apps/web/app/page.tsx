import Link from "next/link"
import { cn } from "@unsealed-crm/ui"
import { Icon, PAGE_ICONS } from "@/components/page-icons"
import { PublicShell, publicPill } from "@/components/public-shell"
import { publicMetadata } from "@/lib/public-metadata"
import { getAuthOptions } from "@/lib/server/auth-options"
import { ServiceStatus } from "./service-status"

/**
 * Public start page. It promises only what the product does today: change a
 * sentence here when the feature behind it changes.
 */

export const metadata = publicMetadata({
  title: "Unsealed CRM: the AI-native CRM, fully hosted",
  wholeTitle: true,
  description:
    "People, companies, deals, tasks and conversations in one workspace, hosted for you. Wax, the built-in assistant, answers questions from your own records.",
  path: "/",
})

const VALUE_POINTS = [
  {
    title: "One workspace",
    body: "Contacts, deals, tasks, calendar, quotes and invoices live in one place and link to each other.",
  },
  {
    title: "AI that asks first",
    body: "Wax answers questions from the records you may see. What AI wants to change waits for a person to approve it, unless you allow it without asking.",
  },
  {
    title: "Nothing to run",
    body: "Open it in the browser on a computer or a phone, or put it on your home screen like an app.",
  },
]

export default async function HomePage() {
  const canSignUp = (await getAuthOptions()).signupMode === "open"
  return (
    <PublicShell>
      <main className="flex flex-col gap-4">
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
              People, companies, deals, tasks and conversations in one calm workspace. Nothing to
              install, and no servers to look after.
            </p>
            <div className="mt-9 flex flex-wrap gap-2">
              {canSignUp ? (
                <Link
                  href="/signup"
                  className={cn(
                    publicPill,
                    "bg-volt text-volt-ink hover:bg-volt-hover focus-visible:ring-volt focus-visible:ring-offset-night",
                  )}
                >
                  Create a workspace
                  <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
                </Link>
              ) : null}
              <Link
                href="/login"
                className={cn(
                  publicPill,
                  canSignUp
                    ? "border border-night-border bg-night-2 text-night-ink hover:bg-white/10 focus-visible:ring-offset-night"
                    : "bg-volt text-volt-ink hover:bg-volt-hover focus-visible:ring-volt focus-visible:ring-offset-night",
                )}
              >
                Log in
              </Link>
            </div>
          </div>
        </section>

        <div className="grid gap-4 lg:grid-cols-12">
          <ServiceStatus className="lg:col-span-5" />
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
                      i === 0 ? "text-volt-ink" : "text-ink-secondary",
                    )}
                  >
                    {point.body}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </PublicShell>
  )
}
