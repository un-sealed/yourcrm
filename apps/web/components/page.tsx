"use client"

import { createContext, useContext, useEffect, useId, useRef, useState } from "react"
import Link from "next/link"
import { CloseGlyph, cn } from "@unsealed-crm/ui"

/**
 * Page kit — "Ink & Volt" (docs/design/DASHBOARD-REDESIGN.md §4).
 *
 * The building blocks every module page is assembled from, so the ~90 pages
 * under `app/app` share one rhythm instead of each inventing a header:
 *
 *   PageHeader        crumb row (back circle · section › parent) · semibold title · description · actions
 *   Card / CardHeader the white surface every section sits on
 *   ListToolbar       search pill + saved views, filters behind a toggle
 *   RecordHero        monogram · RecordHeader · quick-action circles
 *   DetailGrid        main column + side column on wide screens
 *   PropertyList      label/value rows for record facts
 *   FormPage / FormCard / FormSection / FormActions   create & edit forms
 *                     (full width, with a sticky progress + actions rail)
 *
 * Pure presentation: no data fetching, no module knowledge.
 */

export function Icon({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ?? "h-[18px] w-[18px]"}
    >
      {children}
    </svg>
  )
}

export const PAGE_ICONS = {
  plus: <path d="M12 5v14M5 12h14" />,
  back: <path d="M19 12H5M11 18l-6-6 6-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </>
  ),
  filter: <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" />,
  phone: (
    <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />
  ),
  mail: (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  chat: <path d="M21 11.5a8.4 8.4 0 0 1-12.2 7.5L3 21l2-5.8A8.4 8.4 0 1 1 21 11.5z" />,
  trash: <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowUpRight: <path d="M7 17 17 7M8 7h9v9" />,
  edit: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
}

/* ------------------------------------------------------------------ headers */

/**
 * Page title block. A crumb row (round back button, then the section and the
 * parent page) sits over a semibold title and a muted one-line description;
 * actions align to the bottom right.
 */
export function PageHeader({
  eyebrow,
  title,
  count,
  description,
  actions,
  back,
  className,
}: {
  eyebrow?: React.ReactNode
  title: React.ReactNode
  /** Optional record count shown as a chip after the title. */
  count?: number | string | null
  description?: React.ReactNode
  actions?: React.ReactNode
  back?: { href: string; label: string }
  className?: string
}) {
  const crumbs = eyebrow !== undefined || back !== undefined
  return (
    <div
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-6 pt-1",
        className,
      )}
    >
      <div className="min-w-0">
        {crumbs ? (
          <div className="mb-3 flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] font-semibold">
            {back ? <BackButton href={back.href} label={back.label} /> : null}
            {eyebrow ? (
              back ? (
                <span className="text-ink-muted">{eyebrow}</span>
              ) : (
                <span className="inline-flex h-7 items-center gap-2 rounded-pill bg-surface-1 pl-2.5 pr-3 text-[11px] uppercase tracking-[0.12em] text-ink-secondary shadow-card">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-volt" />
                  {eyebrow}
                </span>
              )
            ) : null}
            {eyebrow && back ? <CrumbChevron /> : null}
            {back ? (
              <Link
                href={back.href}
                className="rounded-[6px] text-ink-secondary transition-colors hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
              >
                {back.label}
              </Link>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.03em] text-ink-primary md:text-[32px]">
            {title}
          </h1>
          {count !== undefined && count !== null ? (
            <span className="rounded-pill bg-surface-1 px-2.5 py-1 text-[13px] font-semibold tabular-nums text-ink-secondary shadow-card">
              {count}
            </span>
          ) : null}
        </div>
        {description ? (
          <p className="mt-2 max-w-[68ch] text-[14.5px] leading-relaxed text-ink-muted">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

function CrumbChevron() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-3 w-3 text-ink-muted/60"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

/** The round arrow of a back link; it fills ink and nudges left on hover. */
function BackButton({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={`Back to ${label}`}
      title={`Back to ${label}`}
      className="group/back mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-1 text-ink-primary shadow-card transition-colors hover:bg-brand hover:text-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
    >
      <Icon className="h-4 w-4 transition-transform duration-150 group-hover/back:-translate-x-0.5">
        {PAGE_ICONS.back}
      </Icon>
    </Link>
  )
}

/** Standalone back link (record pages): round arrow button + parent label. */
export function BackLink({
  href,
  label,
  className,
}: {
  href: string
  label: string
  className?: string
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group/back inline-flex items-center gap-2.5 rounded-pill pr-2 text-[13px] font-semibold text-ink-secondary transition-colors hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
        className,
      )}
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-1 text-ink-primary shadow-card transition-colors group-hover/back:bg-brand group-hover/back:text-surface-1">
        <Icon className="h-4 w-4 transition-transform duration-150 group-hover/back:-translate-x-0.5">
          {PAGE_ICONS.back}
        </Icon>
      </span>
      {label}
    </Link>
  )
}

/** Primary page action as a link (e.g. "New person"). */
export function ActionLink({
  href,
  children,
  variant = "primary",
  icon,
  className,
}: {
  href: string
  children: React.ReactNode
  variant?: "primary" | "accent" | "outline"
  icon?: React.ReactNode
  className?: string
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-11 items-center gap-2 rounded-pill px-5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page",
        variant === "primary" && "bg-brand text-surface-1 hover:bg-brand-hover",
        variant === "accent" && "bg-volt text-volt-ink hover:bg-volt-hover",
        variant === "outline" && "bg-surface-1 text-ink-primary shadow-card hover:bg-surface-2",
        className,
      )}
    >
      {icon !== undefined ? <Icon className="h-4 w-4">{icon}</Icon> : null}
      {children}
    </Link>
  )
}

/* -------------------------------------------------------------------- cards */

export function Card({
  children,
  className,
  as: Tag = "section",
  ...rest
}: {
  children: React.ReactNode
  className?: string
  as?: "section" | "div" | "article" | "aside"
} & React.HTMLAttributes<HTMLElement>) {
  return (
    <Tag className={cn("rounded-card bg-surface-1 p-5 shadow-card md:p-6", className)} {...rest}>
      {children}
    </Tag>
  )
}

export function CardHeader({
  title,
  subtitle,
  action,
  id,
  className,
}: {
  title: React.ReactNode
  subtitle?: React.ReactNode
  action?: React.ReactNode
  id?: string
  className?: string
}) {
  return (
    <header className={cn("mb-5 flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <h2 id={id} className="text-[17px] font-semibold text-ink-primary">
          {title}
        </h2>
        {subtitle ? <p className="mt-0.5 text-[13px] text-ink-muted">{subtitle}</p> : null}
      </div>
      {action}
    </header>
  )
}

/* ------------------------------------------------------------------ lists */

export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label: string
  className?: string
}) {
  return (
    <label
      className={cn(
        "flex h-11 w-full min-w-0 items-center gap-2.5 rounded-pill bg-surface-2 px-4 text-sm text-ink-primary transition-shadow focus-within:ring-4 focus-within:ring-brand/10",
        className,
      )}
    >
      <Icon className="h-[18px] w-[18px] shrink-0 text-ink-muted">{PAGE_ICONS.search}</Icon>
      <span className="sr-only">{label}</span>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden"
      />
      {value !== "" ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-surface-1 hover:text-ink-primary"
        >
          <CloseGlyph />
        </button>
      ) : null}
    </label>
  )
}

/**
 * The list page control strip: a white card holding search on the left,
 * saved views and a Filters toggle on the right, and the filter builder
 * underneath — closed until asked for, or while filters are active.
 */
export function ListToolbar({
  search,
  views,
  filters,
  activeFilters = 0,
  extra,
}: {
  search: React.ReactNode
  views?: React.ReactNode
  filters?: React.ReactNode
  /** Number of active filter conditions; opens the panel and badges the toggle. */
  activeFilters?: number
  extra?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const showFilters = filters !== undefined && (open || activeFilters > 0)
  return (
    <div className="mb-4 rounded-card bg-surface-1 p-2.5 shadow-card">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="min-w-[220px] flex-1 md:max-w-md">{search}</div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {views}
          {extra}
          {filters !== undefined ? (
            <button
              type="button"
              aria-expanded={showFilters}
              onClick={() => setOpen((v) => !v)}
              className={cn(
                "inline-flex h-11 items-center gap-2 rounded-pill px-4 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                showFilters
                  ? "bg-brand text-surface-1"
                  : "bg-surface-2 text-ink-primary hover:bg-border",
              )}
            >
              <Icon className="h-4 w-4">{PAGE_ICONS.filter}</Icon>
              Filters
              {activeFilters > 0 ? (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-volt px-1.5 text-[11px] font-bold text-volt-ink">
                  {activeFilters}
                </span>
              ) : null}
            </button>
          ) : null}
        </div>
      </div>
      {showFilters ? <div className="mt-2.5">{filters}</div> : null}
    </div>
  )
}

/* ---------------------------------------------------------------- records */

/** Deterministic monogram tone so a record keeps its colour everywhere. */
const MONOGRAM_TONES = [
  "bg-volt text-volt-ink",
  "bg-brand text-surface-1",
  "bg-series-1 text-white",
  "bg-series-3 text-white",
  "bg-series-2 text-white",
] as const

export function monogramTone(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return MONOGRAM_TONES[h % MONOGRAM_TONES.length] ?? MONOGRAM_TONES[0]
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0] ?? "?"
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : ""
  return `${first}${last}`.toUpperCase()
}

export function Monogram({
  name,
  size = "md",
  className,
}: {
  name: string
  size?: "sm" | "md" | "lg" | "xl"
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold",
        size === "sm" && "h-8 w-8 text-[12px]",
        size === "md" && "h-10 w-10 text-[13px]",
        size === "lg" && "h-14 w-14 text-lg",
        size === "xl" && "h-[72px] w-[72px] text-2xl",
        monogramTone(name),
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  )
}

/** A labelled circular quick action (call, email, …) — link or button. */
export function QuickAction({
  label,
  icon,
  href,
  onClick,
  external,
  tone = "volt",
  disabled = false,
}: {
  label: string
  icon: React.ReactNode
  href?: string
  onClick?: () => void
  external?: boolean
  tone?: "volt" | "plain" | "danger"
  /** Buttons only: blocks clicks (e.g. while a request is in flight). */
  disabled?: boolean
}) {
  const disc = cn(
    "flex h-11 w-11 items-center justify-center rounded-full transition-colors",
    tone === "volt" && "bg-volt text-volt-ink group-hover:bg-volt-hover",
    tone === "plain" && "bg-surface-2 text-ink-primary group-hover:bg-border",
    tone === "danger" && "bg-bad-soft text-bad group-hover:bg-bad group-hover:text-white",
  )
  const body = (
    <>
      <span className={disc}>
        <Icon className="h-[18px] w-[18px]">{icon}</Icon>
      </span>
      <span className="text-[11.5px] font-semibold text-ink-secondary group-hover:text-ink-primary">
        {label}
      </span>
    </>
  )
  const cls =
    "group flex w-14 flex-col items-center gap-1.5 rounded-[16px] py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong disabled:cursor-not-allowed disabled:opacity-45"
  if (href !== undefined) {
    return (
      <a href={href} className={cls} {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
        {body}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cls}>
      {body}
    </button>
  )
}

/**
 * Record page header card: monogram on the left, the shared `RecordHeader`
 * (passed as children) beside it, quick actions underneath.
 */
export function RecordHero({
  name,
  children,
  actions,
  className,
}: {
  name: string
  children: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <Card className={cn("mb-4", className)}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <Monogram name={name} size="xl" />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {actions ? (
        <div className="mt-5 flex flex-wrap gap-1 border-t border-border pt-4">{actions}</div>
      ) : null}
    </Card>
  )
}

export function DetailGrid({ main, side }: { main: React.ReactNode; side?: React.ReactNode }) {
  if (side === undefined) return <div className="flex flex-col gap-4">{main}</div>
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-4">{main}</div>
      <div className="flex min-w-0 flex-col gap-4">{side}</div>
    </div>
  )
}

export function PropertyList({
  items,
  className,
}: {
  items: { label: React.ReactNode; value: React.ReactNode; key?: string }[]
  className?: string
}) {
  return (
    <dl className={cn("flex flex-col", className)}>
      {items.map((item, i) => (
        <div
          key={item.key ?? (typeof item.label === "string" ? item.label : i)}
          className="flex items-start justify-between gap-4 border-b border-border py-3 text-sm first:pt-0 last:border-0 last:pb-0"
        >
          <dt className="shrink-0 text-ink-muted">{item.label}</dt>
          <dd className="min-w-0 break-words text-right font-medium text-ink-primary">
            {item.value === null || item.value === undefined || item.value === "" ? (
              <span className="font-normal text-ink-muted">—</span>
            ) : (
              item.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/* ------------------------------------------------------------------ forms */

/** True inside `FormRail`: `FormActions` renders as the sticky side rail. */
const FormRailContext = createContext(false)

/**
 * Scope where forms get the wide layout: on xl screens the element holding
 * `FormActions` splits into the form plus a sticky rail (progress, section
 * steps, buttons). The grid itself lives in globals.css (`[data-form-rail]`).
 */
export function FormRail({ children, className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <FormRailContext.Provider value>
      <div data-form-rail="" className={className} {...props}>
        {children}
      </div>
    </FormRailContext.Provider>
  )
}

/** Page wrapper for create/edit forms: the same 1440px width as every page. */
export function FormPage({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <FormRail className={cn("mx-auto w-full max-w-[1440px]", className)} {...props} />
}

export function FormCard({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "rounded-card bg-surface-1 shadow-card [counter-reset:form-section]",
        className,
      )}
    >
      {children}
    </div>
  )
}

/**
 * A titled, numbered block of fields: label column left, fields right on wide
 * screens. The rail marks it `data-done` once its required fields are filled,
 * which turns the number into a volt check.
 */
export function FormSection({
  title,
  description,
  children,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  children: React.ReactNode
}) {
  const id = useId()
  // Beside the rail (xl to 2xl) the label column narrows so the fields keep
  // their room.
  const rail = useContext(FormRailContext)
  return (
    <section
      data-form-section=""
      aria-labelledby={id}
      className={cn(
        "group/section grid scroll-mt-4 gap-5 border-b border-border p-5 [counter-increment:form-section] last:border-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8 md:p-7",
        rail &&
          "xl:grid-cols-[180px_minmax(0,1fr)] xl:gap-7 2xl:grid-cols-[220px_minmax(0,1fr)] 2xl:gap-8",
      )}
    >
      <div>
        <span
          aria-hidden="true"
          className="mb-3 flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-[11px] font-bold tabular-nums text-ink-secondary transition-colors duration-200 before:[content:counter(form-section,decimal-leading-zero)] group-data-[done]/section:bg-volt group-data-[done]/section:text-volt-ink group-data-[done]/section:before:hidden"
        >
          <CheckGlyph className="hidden h-3.5 w-3.5 group-data-[done]/section:block" />
        </span>
        <h2 id={id} className="text-[15px] font-semibold text-ink-primary">
          {title}
        </h2>
        {description ? (
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{description}</p>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </section>
  )
}

function CheckGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  )
}

/**
 * The form's buttons. Inside `FormPage` this is the sticky side rail on xl
 * screens; elsewhere (and on smaller screens) a sticky pill at the bottom, so
 * submit is always reachable.
 */
export function FormActions({ children }: { children: React.ReactNode }) {
  const rail = useContext(FormRailContext)
  if (!rail) {
    return (
      <div className="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-pill bg-surface-1 p-2 shadow-pop ring-1 ring-border">
        {children}
      </div>
    )
  }
  return <FormRailPanel>{children}</FormRailPanel>
}

type ControlElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

interface RailSection {
  id: string
  title: string
  /** Required fields in the section, and how many of them are filled. */
  required: number
  filled: number
}

const CONTROLS = "input:not([type=hidden]), select, textarea"

/** A required field counts once it has a valid value (a combobox once picked). */
function requiredFilled(field: HTMLElement): boolean {
  const combobox = field.querySelector("[data-slot=combobox]")
  if (combobox !== null) {
    return combobox.hasAttribute("data-has-value")
  }
  const controls = Array.from(field.querySelectorAll<ControlElement>(CONTROLS))
  return (
    controls.length > 0 &&
    controls.every((control) => control.validity.valid) &&
    controls.some((control) =>
      control instanceof HTMLInputElement && control.type === "checkbox"
        ? control.checked
        : control.value.trim() !== "",
    )
  )
}

/**
 * Required fields of a section: `Field`s marked `required` plus bare
 * `required` controls outside one.
 */
function requiredFieldsOf(section: HTMLElement): HTMLElement[] {
  const fields = Array.from(section.querySelectorAll<HTMLElement>("[data-required]"))
  const bare = Array.from(section.querySelectorAll<ControlElement>(CONTROLS)).filter(
    (control) => control.required && control.closest("[data-required]") === null,
  )
  return [...fields, ...bare]
}

function FormRailPanel({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [sections, setSections] = useState<RailSection[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [shortcut, setShortcut] = useState<string | null>(null)

  useEffect(() => {
    const root = ref.current?.parentElement
    if (root === null || root === undefined) {
      return
    }
    const form = root instanceof HTMLFormElement ? root : root.closest("form")
    const sectionEls = () => Array.from(root.querySelectorAll<HTMLElement>("[data-form-section]"))

    let frame = 0
    let last = ""
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const next = sectionEls().map((el) => {
          const required = requiredFieldsOf(el)
          const filled = required.filter(requiredFilled).length
          el.toggleAttribute("data-done", required.length > 0 && filled === required.length)
          return {
            id: el.getAttribute("aria-labelledby") ?? "",
            title: el.querySelector("h2")?.textContent?.trim() ?? "",
            required: required.length,
            filled,
          }
        })
        const key = JSON.stringify(next)
        if (key !== last) {
          last = key
          setSections(next)
        }
        // The current section is the last one whose top passed a third of
        // the viewport (the first until then).
        const els = sectionEls()
        const line = window.innerHeight / 3
        const current = els.filter((el) => el.getBoundingClientRect().top < line).at(-1) ?? els[0]
        setActive(current?.getAttribute("aria-labelledby") ?? null)
      })
    }
    measure()

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && form !== null) {
        event.preventDefault()
        form.requestSubmit()
      }
    }
    if (form !== null) {
      setShortcut(/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl")
    }

    const observer = new MutationObserver(measure)
    observer.observe(root, { childList: true, subtree: true })
    root.addEventListener("input", measure)
    root.addEventListener("change", measure)
    root.addEventListener("keydown", onKeyDown)
    document.addEventListener("scroll", measure, { capture: true, passive: true })
    window.addEventListener("resize", measure)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      root.removeEventListener("input", measure)
      root.removeEventListener("change", measure)
      root.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("scroll", measure, { capture: true })
      window.removeEventListener("resize", measure)
    }
  }, [])

  const required = sections.reduce((sum, section) => sum + section.required, 0)
  const filled = sections.reduce((sum, section) => sum + section.filled, 0)
  const ready = filled === required
  const jumpTo = (id: string) => {
    const section = document.getElementById(id)?.closest<HTMLElement>("[data-form-section]")
    if (section === null || section === undefined) {
      return
    }
    section.scrollIntoView({ behavior: "smooth", block: "start" })
    section
      .querySelector<ControlElement>("input:not([type=hidden]), select, textarea")
      ?.focus({ preventScroll: true })
  }

  return (
    <div
      ref={ref}
      data-form-actions=""
      className="sticky bottom-3 z-10 mt-4 flex flex-col rounded-pill bg-surface-1 p-2 shadow-pop ring-1 ring-border xl:bottom-auto xl:top-4 xl:mt-0 xl:rounded-card xl:p-0 xl:shadow-card xl:ring-0"
    >
      {sections.length > 1 ? (
        <div className="hidden border-b border-border p-5 xl:block">
          {required > 0 ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                  Required
                </p>
                <p
                  aria-live="polite"
                  className={cn(
                    "text-[12px] font-semibold tabular-nums",
                    ready ? "text-good" : "text-ink-secondary",
                  )}
                >
                  {ready ? "Ready to save" : `${filled} of ${required} filled`}
                </p>
              </div>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-volt transition-[width] duration-300"
                  style={{ width: `${(filled / required) * 100}%` }}
                />
              </div>
            </>
          ) : (
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
              On this page
            </p>
          )}
          <ol className={cn("-mx-2 flex flex-col gap-0.5", required > 0 ? "mt-4" : "mt-2.5")}>
            {sections.map((section, index) => {
              const done = section.required > 0 && section.filled === section.required
              const current = active === section.id
              return (
                <li key={section.id}>
                  <button
                    type="button"
                    onClick={() => jumpTo(section.id)}
                    aria-current={current ? "step" : undefined}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-[14px] px-2 py-1.5 text-left text-[13.5px] transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                      current
                        ? "bg-surface-2 font-semibold text-ink-primary"
                        : "font-medium text-ink-secondary",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10.5px] font-bold tabular-nums transition-colors",
                        done
                          ? "bg-volt text-volt-ink"
                          : current
                            ? "bg-brand text-surface-1"
                            : "bg-surface-2 text-ink-muted",
                      )}
                    >
                      {done ? (
                        <CheckGlyph className="h-3 w-3" />
                      ) : (
                        String(index + 1).padStart(2, "0")
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{section.title}</span>
                    {section.required === 0 ? (
                      <span className="shrink-0 text-[11.5px] font-medium text-ink-muted">
                        Optional
                      </span>
                    ) : done ? (
                      <span className="sr-only">(done)</span>
                    ) : (
                      <span className="shrink-0 text-[11.5px] font-semibold tabular-nums text-ink-muted">
                        {section.filled}/{section.required}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2 xl:flex-col-reverse xl:items-stretch xl:p-5 xl:[&>*]:w-full">
        {children}
      </div>
      {shortcut !== null ? (
        <p className="-mt-2 hidden pb-4 text-center text-[11.5px] font-medium text-ink-muted xl:block">
          Press{" "}
          <kbd className="rounded-[6px] border border-border px-1.5 py-px font-sans text-[11px] font-semibold">
            {shortcut}
          </kbd>{" "}
          <kbd className="rounded-[6px] border border-border px-1.5 py-px font-sans text-[11px] font-semibold">
            Enter
          </kbd>{" "}
          to save
        </p>
      ) : null}
    </div>
  )
}
