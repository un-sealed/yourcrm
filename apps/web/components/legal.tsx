import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cn } from "@unsealed-crm/ui"
import {
  COMPANY,
  FACT_GAPS,
  LEGAL_PAGES,
  legalIsPublic,
  type FactName,
  type LegalHref,
} from "@/lib/company"
import { NOT_INDEXED, publicMetadata } from "@/lib/public-metadata"

/** Building blocks of the legal pages in `app/legal`. */

/**
 * Drafts can be read on development servers only. In production the address
 * does not exist until the pages are published.
 */
export function legalIsReachable(): boolean {
  return legalIsPublic() || process.env.NODE_ENV !== "production"
}

/** Nothing for a page that is not there: its title would give it away. */
export function legalMetadata(href: LegalHref): Metadata {
  const page = LEGAL_PAGES.find((entry) => entry.href === href)
  if (!page || !legalIsReachable()) return {}
  return {
    ...publicMetadata({ title: page.title, description: page.description, path: page.href }),
    ...(legalIsPublic() ? {} : { robots: NOT_INDEXED }),
  }
}

/** A gap that somebody has to fill. */
export function Gap({ children }: { children: React.ReactNode }) {
  return (
    <mark className="rounded-[6px] bg-warn-soft px-1.5 py-0.5 font-medium text-warn">
      [{children}]
    </mark>
  )
}

/** The details that are addresses to write to. */
const EMAILS: FactName[] = ["email", "privacyEmail"]

/** A detail from `lib/company.ts`, or a marked gap while nobody has filled it in. */
export function Fact({ name }: { name: FactName }) {
  const value = COMPANY.facts[name]
  if (!value) return <Gap>{FACT_GAPS[name]}</Gap>
  return EMAILS.includes(name) ? <a href={`mailto:${value}`}>{value}</a> : <>{value}</>
}

export function LegalPage({
  href,
  intro,
  children,
}: {
  href: LegalHref
  intro: React.ReactNode
  children: React.ReactNode
}) {
  // The layout says "not found" already. But Next renders a page beside its layout and not after it,
  // so without this the whole draft would be in the source of that answer.
  if (!legalIsReachable()) notFound()
  const page = LEGAL_PAGES.find((entry) => entry.href === href)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav
        aria-label="Legal pages"
        className="rounded-card bg-surface-1 p-3 shadow-card lg:sticky lg:top-4 print:hidden"
      >
        <ul className="flex flex-wrap gap-1 lg:flex-col">
          {LEGAL_PAGES.map((entry) => (
            <li key={entry.href}>
              <Link
                href={entry.href}
                aria-current={entry.href === href ? "page" : undefined}
                className={cn(
                  "flex min-h-10 items-center rounded-pill px-3.5 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                  entry.href === href
                    ? "bg-surface-2 text-ink-primary"
                    : "text-ink-secondary hover:bg-surface-2 hover:text-ink-primary",
                )}
              >
                {entry.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <main className="rounded-card bg-surface-1 px-5 py-7 shadow-card md:px-12 md:py-12 print:p-0 print:shadow-none">
        {legalIsPublic() ? null : (
          <p
            role="note"
            className="mb-8 rounded-[16px] bg-warn-soft px-4 py-3 text-sm font-medium text-warn"
          >
            Draft. A lawyer has to review this text before it is published. Marked passages are
            still missing.
          </p>
        )}
        <h1 className="text-[32px] font-light leading-[1.1] tracking-[-0.035em] text-ink-primary md:text-[44px]">
          {page?.title}
        </h1>
        <p className="mt-3 text-[13px] text-ink-muted">
          Applies from <Fact name="effectiveDate" />
        </p>
        <div className="mt-6 max-w-[70ch] text-[15px] leading-relaxed text-ink-secondary [&_a]:font-medium [&_a]:text-ink-primary [&_a]:underline [&_a]:underline-offset-4 [&_li]:mt-1.5 [&_p]:mt-3 [&_strong]:font-semibold [&_strong]:text-ink-primary [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
          <p>{intro}</p>
          {children}
        </div>
      </main>
    </div>
  )
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="text-[19px] font-semibold tracking-[-0.01em] text-ink-primary">{title}</h2>
      {children}
    </section>
  )
}

/** A list of things with two or three properties. On a phone each of them becomes a block. */
export function LegalTable({
  caption,
  columns,
  rows,
}: {
  caption: string
  columns: string[]
  rows: React.ReactNode[][]
}) {
  return (
    // The roles repeat what the elements mean, because browsers stop treating
    // a table as one when its rows are laid out as blocks.
    <table role="table" className="mt-4 block w-full text-[14px] sm:table sm:table-fixed">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup" className="hidden sm:table-header-group">
        <tr role="row" className="text-left text-[12px] text-ink-muted">
          {columns.map((column, index) => (
            <th
              key={column}
              role="columnheader"
              scope="col"
              className={cn(
                "py-2 pr-4 font-medium",
                index === 0 && columns.length < 4 && "w-[38%]",
              )}
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block sm:table-row-group">
        {rows.map((cells, row) => (
          <tr
            key={row}
            role="row"
            className="block border-t border-border py-3 align-top sm:table-row sm:py-0"
          >
            {cells.map((cell, index) => (
              <td
                key={columns[index]}
                role="cell"
                className={cn(
                  "block [overflow-wrap:anywhere] sm:table-cell sm:py-3 sm:pr-4",
                  index === 0 ? "font-medium text-ink-primary" : "mt-1.5 sm:mt-0",
                )}
              >
                {index === 0 ? null : (
                  <span className="block text-[12px] text-ink-muted sm:hidden">
                    {columns[index]}
                  </span>
                )}
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
