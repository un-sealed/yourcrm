import { cn } from "@unsealed-crm/ui"

/**
 * Small presentation helpers shared by the admin pages (settings,
 * integrations, API & webhooks, marketplace). They complement the page kit
 * in `components/page.tsx` with the pieces admin screens repeat: inset
 * tables, inline notices, inset list rows, code blocks and gallery tiles.
 *
 * Pure presentation — "Ink & Volt" tokens only (docs/design/DASHBOARD-REDESIGN.md §4).
 */

/** Inline feedback line. `error` → role="alert", the others → role="status". */
export function Notice({
  tone,
  children,
  className,
}: {
  tone: "error" | "success" | "info"
  children: React.ReactNode
  className?: string
}) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-[16px] px-4 py-3 text-sm font-medium",
        tone === "error" && "bg-bad-soft text-bad",
        tone === "success" && "bg-good-soft text-good",
        tone === "info" && "bg-surface-2 text-ink-secondary",
        className,
      )}
    >
      <span aria-hidden="true" className="mt-px shrink-0 font-bold">
        {tone === "error" ? "!" : tone === "success" ? "✓" : "i"}
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  )
}

/** Inset table in the DataTable style: `--surface-2` header row, hairline rows. */
export function InsetTable({
  caption,
  children,
  className,
}: {
  caption: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("-mx-1 overflow-x-auto", className)}>
      <table className="w-full min-w-max text-sm">
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  )
}

export function InsetHead({ children }: { children: React.ReactNode }) {
  return (
    <thead>
      <tr className="bg-surface-2 [&>th:first-child]:rounded-l-[14px] [&>th:last-child]:rounded-r-[14px]">
        {children}
      </tr>
    </thead>
  )
}

export function Th({
  children,
  align = "left",
}: {
  children: React.ReactNode
  align?: "left" | "right"
}) {
  return (
    <th
      scope="col"
      className={cn(
        "whitespace-nowrap px-4 py-3 text-[12px] font-medium text-ink-muted",
        align === "right" ? "text-right" : "text-left",
      )}
    >
      {children}
    </th>
  )
}

export function Tr({ children }: { children: React.ReactNode }) {
  return <tr className="h-[60px] border-b border-border last:border-0">{children}</tr>
}

export function Td({
  children,
  align = "left",
  className,
}: {
  children: React.ReactNode
  align?: "left" | "right"
  className?: string
}) {
  return (
    <td className={cn("px-4 py-2", align === "right" && "text-right", className)}>{children}</td>
  )
}

/** A grouped row on an inset panel — for lists that are not tabular. */
export function InsetRow({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <li
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-surface-2 px-4 py-3",
        className,
      )}
    >
      {children}
    </li>
  )
}

export function CodeBlock({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <pre
      className={cn(
        "overflow-auto rounded-[16px] bg-surface-2 p-4 font-mono text-xs leading-relaxed text-ink-primary",
        className,
      )}
    >
      {children}
    </pre>
  )
}

const TILE_TONES = [
  "bg-volt text-volt-ink",
  "bg-brand text-surface-1",
  "bg-series-1 text-white",
  "bg-series-3 text-white",
  "bg-series-4 text-white",
] as const

/** Square app icon tile for galleries: deterministic tone from the name. */
export function AppIconTile({
  name,
  size = "md",
  className,
}: {
  name: string
  size?: "md" | "lg"
  className?: string
}) {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  const tone = TILE_TONES[h % TILE_TONES.length] ?? TILE_TONES[0]
  const letters = name
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase()
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center font-semibold",
        size === "md" && "h-12 w-12 rounded-[16px] text-[15px]",
        size === "lg" && "h-16 w-16 rounded-[16px] text-xl",
        tone,
        className,
      )}
    >
      {letters || "?"}
    </span>
  )
}
