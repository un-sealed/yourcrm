"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { Button, cn } from "@unsealed-crm/ui"
import { BrandMark } from "@/components/brand-mark"
import { logoutPortal } from "./portal-client"

/**
 * Customer portal chrome.
 *
 * Deliberately NOT the app shell: no workspace switcher, no member nav, no
 * `components/nav-sections.ts` entry (that file belongs to the CRM sidebar
 * and a customer must never appear in it). The portal is a separate, much
 * smaller surface reached at `/portal`.
 */

const LINKS = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/tickets", label: "Tickets" },
  { href: "/portal/invoices", label: "Invoices" },
  { href: "/portal/quotes", label: "Quotes" },
] as const

/** Sign-in and link-verification pages render bare (no nav, no sign-out). */
function isAuthRoute(pathname: string): boolean {
  return pathname.startsWith("/portal/login") || pathname.startsWith("/portal/verify")
}

export function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/portal"
  const router = useRouter()

  if (isAuthRoute(pathname)) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10 sm:py-16">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <BrandMark className="h-9 w-9" />
          <span className="text-[16px] font-semibold text-ink-primary">Customer portal</span>
        </div>
        <div className="rounded-card bg-surface-1 p-6 shadow-card sm:p-8">{children}</div>
      </main>
    )
  }

  async function signOut(): Promise<void> {
    try {
      await logoutPortal()
    } finally {
      router.push("/portal/login")
      router.refresh()
    }
  }

  return (
    <div className="min-h-dvh">
      <header className="border-b border-border bg-surface-1">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/portal"
            className="flex w-fit items-center gap-2.5 rounded-pill text-[15px] font-semibold text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          >
            <BrandMark className="h-9 w-9" />
            Customer portal
          </Link>
          <div className="flex items-center justify-between gap-2">
            {/* Horizontal scroll rather than a hamburger: four links fit on a
                phone, and a disclosure menu would hide the whole portal. */}
            <nav
              aria-label="Portal"
              className="flex gap-1 overflow-x-auto rounded-pill bg-surface-2 p-1"
            >
              {LINKS.map((link) => {
                const active =
                  link.href === "/portal" ? pathname === "/portal" : pathname.startsWith(link.href)
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center rounded-pill px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                      active
                        ? "bg-brand text-surface-1"
                        : "text-ink-secondary hover:bg-surface-1 hover:text-ink-primary",
                    )}
                  >
                    {link.label}
                  </Link>
                )
              })}
            </nav>
            <Button type="button" variant="ghost" size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:py-8">{children}</main>
    </div>
  )
}
