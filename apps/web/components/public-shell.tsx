import Link from "next/link"
import { cn } from "@unsealed-crm/ui"
import { LEGAL_PAGES, legalIsPublic } from "@/lib/company"
import { getAuthOptions } from "@/lib/server/auth-options"
import { BrandMark } from "./brand-mark"

/** Header and footer of the pages that visitors without an account see. */

export const publicPill =
  "inline-flex h-11 items-center justify-center gap-2 rounded-pill px-5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page"

const footerLink =
  "rounded-[6px] underline-offset-4 hover:text-ink-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"

export async function PublicShell({ children }: { children: React.ReactNode }) {
  const { signupMode } = await getAuthOptions()
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col gap-4 p-3 md:p-4">
      <header className="flex items-center justify-between gap-3 rounded-pill bg-surface-1 py-2 pl-2 pr-2 shadow-card print:hidden">
        <Link
          href="/"
          aria-label="Unsealed CRM, home"
          className="flex items-center gap-2.5 rounded-pill pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
        >
          <BrandMark className="h-9 w-9" />
          {/* No room for it next to both buttons on the smallest phones. */}
          <span className="text-[16px] font-semibold text-ink-primary max-[359px]:hidden">
            Unsealed CRM
          </span>
        </Link>
        <nav aria-label="Account" className="flex items-center gap-1.5">
          <Link
            href="/login"
            className={cn(publicPill, "h-9 px-4 text-ink-primary hover:bg-surface-2")}
          >
            Log in
          </Link>
          {signupMode === "open" ? (
            <Link
              href="/signup"
              className={cn(publicPill, "h-9 bg-brand px-4 text-surface-1 hover:bg-brand-hover")}
            >
              Sign up
            </Link>
          ) : null}
        </nav>
      </header>
      {children}
      <footer className="mt-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-3 pb-2 pt-4 text-[13px] text-ink-secondary print:hidden">
        <p>Unsealed CRM</p>
        {legalIsPublic() ? (
          <nav aria-label="Legal">
            <ul className="flex flex-wrap gap-x-5 gap-y-2">
              {LEGAL_PAGES.map((page) => (
                <li key={page.href}>
                  <Link href={page.href} className={footerLink}>
                    {page.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </footer>
    </div>
  )
}
