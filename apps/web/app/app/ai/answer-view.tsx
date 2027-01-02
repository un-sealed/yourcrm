"use client"

import { useState } from "react"
import Link from "next/link"
import { Tooltip, cn } from "@unsealed-crm/ui"
import {
  datasetColumnAlign,
  formatCellValue,
  parseAnswerBlocks,
  parseInline,
  type AnswerBlock,
  type CellAlign,
  type InlineSpan,
  type ToolDataset,
} from "./answer"

/**
 * Renders an assistant answer (spec 34-ai-assistant §3) in the Ink & Volt
 * style: prose at a readable measure, tables as framed data cards, lists
 * with number discs, `>` quotes as callouts.
 *
 * Nothing here ever builds HTML from model output — every branch emits a
 * fixed React element with the model's text as a child, so there is no
 * injection surface and no sanitiser to maintain. Links are limited to
 * http(s) and in-app paths by `safeHref` in the parser.
 */

const ALIGN_CLASS: Record<CellAlign, string> = {
  left: "text-left",
  right: "text-right tabular-nums",
  center: "text-center",
}

/* ------------------------------- copy ---------------------------------- */

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Ghost button that copies `text` and says so for a moment. */
export function CopyButton({
  text,
  label = "Copy",
  className,
}: {
  text: string
  label?: string
  className?: string
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(text).then((ok) => {
          setState(ok ? "copied" : "failed")
          window.setTimeout(() => setState("idle"), 1600)
        })
      }}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-pill px-3 text-[12.5px] font-semibold text-ink-secondary transition-colors hover:bg-surface-2 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
        className,
      )}
    >
      {state === "copied" ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-3.5 w-3.5 text-good"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12 5 5 9-10" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-3.5 w-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="9" y="9" width="12" height="12" rx="2.5" />
          <path d="M5 15V5a2 2 0 0 1 2-2h10" />
        </svg>
      )}
      <span aria-live="polite">
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label}
      </span>
    </button>
  )
}

/* ------------------------------ inline --------------------------------- */

function shortId(id: string): string {
  return `${id.slice(0, 4)}…${id.slice(-4)}`
}

function Spans({ spans }: { spans: InlineSpan[] }) {
  return (
    <>
      {spans.map((span, index) => {
        const key = `${span.kind}-${String(index)}`
        if (span.kind === "bold") {
          return (
            <strong key={key} className="font-semibold text-ink-primary">
              {span.text}
            </strong>
          )
        }
        if (span.kind === "italic") {
          return (
            <em key={key} className="italic">
              {span.text}
            </em>
          )
        }
        if (span.kind === "code") {
          return (
            <code
              key={key}
              className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 font-mono text-[0.84em] text-ink-primary"
            >
              {span.text}
            </code>
          )
        }
        if (span.kind === "link") {
          const linkClass =
            "font-semibold text-ink-primary underline decoration-volt decoration-2 underline-offset-[3px] transition-colors hover:decoration-ink-primary"
          return span.href.startsWith("/") ? (
            <Link key={key} href={span.href} className={linkClass}>
              {span.text}
            </Link>
          ) : (
            <a
              key={key}
              href={span.href}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              {span.text}
              <span aria-hidden="true" className="ml-0.5 text-[0.8em] text-ink-muted">
                ↗
              </span>
            </a>
          )
        }
        if (span.kind === "id") {
          // A raw UUID wrapping mid-sentence is unreadable; keep it as a
          // compact chip with the full value one hover (or focus) away.
          return (
            <Tooltip key={key} heading="Record id" content={span.text}>
              <button
                type="button"
                onClick={() => void copyText(span.text)}
                aria-label={`Record id ${span.text} (click to copy)`}
                className="mx-0.5 inline-flex h-6 items-center rounded-[7px] bg-surface-2 px-1.5 align-baseline font-mono text-[12px] text-ink-secondary transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
              >
                {shortId(span.text)}
              </button>
            </Tooltip>
          )
        }
        return <span key={key}>{span.text}</span>
      })}
    </>
  )
}

/** A cell's text without Markdown emphasis, for copying and total detection. */
function plainCell(cell: string): string {
  return cell.replace(/\*\*|__|`/g, "").trim()
}

/* ------------------------------- table --------------------------------- */

/** Rows as tab-separated text: pastes straight into a spreadsheet. */
function tableAsTsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((row) => row.map(plainCell).join("\t")).join("\n")
}

/**
 * A Markdown table as a framed data card: tinted header, hairline rows,
 * numbers right-aligned in tabular figures, a "Total" row set apart. Scrolls
 * horizontally inside its frame so a wide table never widens the chat.
 */
function AnswerTable({ block }: { block: Extract<AnswerBlock, { kind: "table" }> }) {
  const columns = block.headers.length
  return (
    <figure className="flex max-w-full flex-col gap-1.5">
      <div
        className={cn(
          "max-w-full overflow-hidden rounded-[16px] border border-border bg-surface-1",
          // Two-column answers hug their content (a full-width two-column
          // table reads as two lists); wider ones use the column.
          columns <= 2 ? "w-fit min-w-[20rem]" : "w-full",
        )}
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr className="bg-surface-2">
                {block.headers.map((header, index) => (
                  <th
                    key={`${header}-${String(index)}`}
                    scope="col"
                    className={cn(
                      "whitespace-nowrap px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-muted",
                      ALIGN_CLASS[block.aligns[index] ?? "left"],
                    )}
                  >
                    <Spans spans={parseInline(header)} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => {
                const total = /\btotal\b/i.test(plainCell(row[0] ?? ""))
                return (
                  <tr
                    key={`row-${String(rowIndex)}`}
                    className={cn(
                      "border-t border-border transition-colors",
                      total ? "bg-surface-2/70 font-semibold" : "hover:bg-surface-2/50",
                    )}
                  >
                    {row.map((cell, cellIndex) => {
                      const align = block.aligns[cellIndex] ?? "left"
                      return (
                        <td
                          key={`cell-${String(cellIndex)}`}
                          className={cn(
                            "px-4 py-2.5 align-top leading-snug text-ink-primary",
                            ALIGN_CLASS[align],
                            cellIndex === 0 && !total && "font-medium",
                            align === "right" && "whitespace-nowrap",
                          )}
                        >
                          {cell === "" ? (
                            <span className="text-ink-muted">—</span>
                          ) : (
                            <Spans spans={parseInline(cell)} />
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <figcaption className="flex items-center justify-between gap-3 pl-1 text-[12px] text-ink-muted">
        <span>
          {block.rows.length} {block.rows.length === 1 ? "row" : "rows"}
        </span>
        <CopyButton
          text={tableAsTsv(block.headers, block.rows)}
          label="Copy table"
          className="h-7"
        />
      </figcaption>
    </figure>
  )
}

/* ------------------------------- blocks -------------------------------- */

function Blocks({ blocks, compact = false }: { blocks: AnswerBlock[]; compact?: boolean }) {
  return (
    <>
      {blocks.map((block, index) => {
        const key = `${block.kind}-${String(index)}`
        switch (block.kind) {
          case "table":
            return <AnswerTable key={key} block={block} />
          case "code":
            return (
              <figure key={key} className="overflow-hidden rounded-[16px] border border-border">
                <figcaption className="flex items-center justify-between bg-surface-2 py-1 pl-4 pr-1 text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-muted">
                  {block.language ?? "text"}
                  <CopyButton text={block.code} className="h-7" />
                </figcaption>
                <pre className="overflow-x-auto bg-surface-1 p-4 font-mono text-[12.5px] leading-relaxed text-ink-primary">
                  <code>{block.code}</code>
                </pre>
              </figure>
            )
          case "heading": {
            const Tag = block.level === 1 ? "h3" : block.level === 2 ? "h4" : "h5"
            return (
              <Tag
                key={key}
                className={cn(
                  "text-ink-primary",
                  index > 0 && "mt-1.5",
                  block.level === 1 && "text-[18px] font-semibold tracking-[-0.01em]",
                  block.level === 2 && "text-[16px] font-semibold",
                  block.level === 3 &&
                    "text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-muted",
                )}
              >
                <Spans spans={block.spans} />
              </Tag>
            )
          }
          case "list":
            return block.ordered ? (
              <ol key={key} start={block.start} className="flex flex-col gap-2.5">
                {block.items.map((item, itemIndex) => (
                  <li key={`item-${String(itemIndex)}`} className="flex gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-[3px] flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 px-1.5 text-[12px] font-semibold tabular-nums text-ink-secondary"
                    >
                      {block.start + itemIndex}
                    </span>
                    <ListItemBody item={item} />
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={key} className="flex flex-col gap-1.5">
                {block.items.map((item, itemIndex) => (
                  <li key={`item-${String(itemIndex)}`} className="flex gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-[0.7em] h-1.5 w-1.5 shrink-0 rounded-full bg-ink-muted"
                    />
                    <ListItemBody item={item} />
                  </li>
                ))}
              </ul>
            )
          case "quote":
            return (
              <aside
                key={key}
                className="flex gap-3 rounded-[16px] bg-surface-2 py-3 pl-3 pr-4 text-[14px] text-ink-secondary"
              >
                <span aria-hidden="true" className="w-1 shrink-0 rounded-full bg-volt" />
                <div className="flex min-w-0 flex-col gap-2">
                  <Blocks blocks={block.blocks} compact />
                </div>
              </aside>
            )
          case "rule":
            return <hr key={key} className="my-1 border-border" />
          default:
            // Prose keeps a readable measure; tables and code are free to
            // use the column's full width.
            return (
              <p key={key} className={cn(!compact && "max-w-[72ch]")}>
                <Spans spans={block.spans} />
              </p>
            )
        }
      })}
    </>
  )
}

function ListItemBody({ item }: { item: { spans: InlineSpan[]; children: InlineSpan[][] } }) {
  return (
    <div className="min-w-0 max-w-[72ch]">
      <Spans spans={item.spans} />
      {item.children.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-1 text-[14px] text-ink-secondary">
          {item.children.map((child, childIndex) => (
            <li key={`child-${String(childIndex)}`} className="flex gap-2.5">
              <span
                aria-hidden="true"
                className="mt-[0.65em] h-1 w-2 shrink-0 rounded-full bg-border-strong"
              />
              <span className="min-w-0">
                <Spans spans={child} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function AnswerBody({ content }: { content: string }) {
  const blocks = parseAnswerBlocks(content)
  // A parse that finds nothing still has to show the answer.
  if (blocks.length === 0) {
    return <p className="whitespace-pre-wrap text-[15px] text-ink-primary">{content}</p>
  }
  return (
    <div className="flex flex-col gap-3.5 text-[15px] leading-[1.7] text-ink-primary">
      <Blocks blocks={blocks} />
    </div>
  )
}

/* ------------------------------ sources -------------------------------- */

/**
 * The rows the assistant actually read, straight from the reports engine —
 * strictly better evidence than the model's retelling. `scope: "own"` is
 * surfaced, because a figure covering only the asker's records is a
 * materially different claim from one covering the workspace.
 */
export function ToolDataTable({ dataset }: { dataset: ToolDataset }) {
  const aligns = dataset.columns.map((column) => datasetColumnAlign(dataset.rows, column.key))
  if (dataset.rows.length === 0) {
    return (
      <p className="px-4 py-4 text-center text-[13px] text-ink-muted">
        The query returned no rows.
      </p>
    )
  }
  return (
    <div className="max-h-72 overflow-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead className="sticky top-0 bg-surface-2">
          <tr>
            {dataset.columns.map((column, index) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  "whitespace-nowrap px-4 py-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-muted",
                  ALIGN_CLASS[aligns[index] ?? "left"],
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dataset.rows.map((row, rowIndex) => (
            <tr key={`row-${String(rowIndex)}`} className="border-t border-border">
              {dataset.columns.map((column, index) => (
                <td
                  key={column.key}
                  className={cn(
                    "px-4 py-2 align-top text-ink-primary",
                    ALIGN_CLASS[aligns[index] ?? "left"],
                  )}
                >
                  {formatCellValue(row[column.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export type SourceEntry = {
  id: string
  tool: string
  summary: string | null
  outcome: "succeeded" | "failed" | "denied"
  dataset: ToolDataset | null
}

const OUTCOME_DOT: Record<SourceEntry["outcome"], string> = {
  succeeded: "bg-good",
  denied: "bg-warn",
  failed: "bg-bad",
}

/** One row per lookup the assistant made, each expandable to its data. */
export function SourcesPanel({ sources }: { sources: SourceEntry[] }) {
  return (
    <ol className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-surface-1">
      {sources.map((source, index) => (
        <SourceRow key={source.id} source={source} first={index === 0} />
      ))}
    </ol>
  )
}

function SourceRow({ source, first }: { source: SourceEntry; first: boolean }) {
  const [open, setOpen] = useState(false)
  const rows = source.dataset?.rowCount ?? source.dataset?.rows.length ?? null
  const expandable = source.dataset !== null
  return (
    <li className={cn(!first && "border-t border-border")}>
      <button
        type="button"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[13px] transition-colors enabled:hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-strong disabled:cursor-default"
      >
        <span
          aria-hidden="true"
          className={cn("h-2 w-2 shrink-0 rounded-full", OUTCOME_DOT[source.outcome])}
        />
        <span className="shrink-0 text-[12.5px] font-semibold text-ink-primary">{source.tool}</span>
        <span
          className="min-w-0 flex-1 truncate text-ink-secondary"
          title={source.summary ?? undefined}
        >
          {source.summary ?? source.outcome}
        </span>
        {source.dataset?.scope === "own" ? (
          <span className="shrink-0 rounded-pill bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
            your records
          </span>
        ) : null}
        {source.dataset?.truncated ? (
          <span className="shrink-0 rounded-pill bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn">
            truncated
          </span>
        ) : null}
        {rows !== null ? (
          <span className="shrink-0 tabular-nums text-ink-muted">
            {rows} {rows === 1 ? "row" : "rows"}
          </span>
        ) : null}
        {expandable ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform",
              open && "rotate-90",
            )}
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        ) : null}
      </button>
      {open && source.dataset !== null ? (
        <div className="border-t border-border">
          <ToolDataTable dataset={source.dataset} />
        </div>
      ) : null}
    </li>
  )
}
