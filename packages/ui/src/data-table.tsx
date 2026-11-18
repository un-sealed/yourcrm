import * as React from "react"
import { Button } from "./button"
import { Checkbox } from "./checkbox"
import { useControlledState } from "./controlled"
import { EmptyState } from "./empty-state"
import { useDismiss } from "./floating"
import { SortGlyph } from "./icons"
import { Skeleton } from "./skeleton"
import { Tooltip } from "./tooltip"
import { cn } from "./utils"

/* --------------------------------- types --------------------------------- */

export type DataTableSortDirection = "asc" | "desc"

export interface DataTableSort {
  columnId: string
  direction: DataTableSortDirection
}

export interface DataTableEditingCell {
  rowId: string
  columnId: string
}

export interface DataTableColumn<T> {
  id: string
  header: React.ReactNode
  accessor: (row: T) => React.ReactNode
  sortable?: boolean
  align?: "left" | "center" | "right"
  width?: string
  renderEdit?: (args: {
    row: T
    onCommit: (patch: Partial<T>) => void
    onCancel: () => void
  }) => React.ReactNode
}

/** Cursor pagination: `cursor` in (current position), `nextCursor` out. */
export interface DataTablePagination {
  cursor: string | null
  nextCursor: string | null
  limit: number
}

export interface DataTableProps<T> {
  rows: T[]
  columns: DataTableColumn<T>[]
  getRowId: (row: T) => string
  sort?: DataTableSort | null
  onSortChange?: (sort: DataTableSort | null) => void
  columnOrder?: string[]
  onColumnOrderChange?: (order: string[]) => void
  hiddenColumns?: string[]
  onHiddenColumnsChange?: (hidden: string[]) => void
  selectedIds?: string[]
  onSelectionChange?: (ids: string[]) => void
  selectable?: boolean
  loading?: boolean
  skeletonRowCount?: number
  empty?: React.ReactNode
  pagination?: DataTablePagination
  onPageChange?: (cursor: string | null) => void
  editingCell?: DataTableEditingCell | null
  onEditingCellChange?: (cell: DataTableEditingCell | null) => void
  onRowCommit?: (rowId: string, patch: Partial<T>) => void
  ariaLabel?: string
  className?: string
  ref?: React.Ref<HTMLDivElement>
}

/* -------------------------------- helpers -------------------------------- */

export type SelectionState = "none" | "some" | "all"

/** Header-checkbox state derived from visible row ids and the selection. */
export function getSelectionState(rowIds: string[], selectedIds: string[]): SelectionState {
  if (rowIds.length === 0) {
    return "none"
  }
  const count = rowIds.filter((id) => selectedIds.includes(id)).length
  if (count === 0) {
    return "none"
  }
  return count === rowIds.length ? "all" : "some"
}

export function toggleRowSelected(selectedIds: string[], rowId: string): string[] {
  return selectedIds.includes(rowId)
    ? selectedIds.filter((id) => id !== rowId)
    : [...selectedIds, rowId]
}

/** Header checkbox toggle: select all visible rows, or clear when all selected. */
export function toggleAllSelected(selectedIds: string[], visibleIds: string[]): string[] {
  return getSelectionState(visibleIds, selectedIds) === "all" ? [] : [...visibleIds]
}

/** Sort cycling for a header click: none -> asc -> desc -> none. */
export function nextSortDirection(
  current: DataTableSort | null,
  columnId: string,
): DataTableSort | null {
  if (current === null || current === undefined || current.columnId !== columnId) {
    return { columnId, direction: "asc" }
  }
  if (current.direction === "asc") {
    return { columnId, direction: "desc" }
  }
  return null
}

/** Move a column id by `delta` (-1 left, +1 right); out-of-bounds is a no-op. */
export function moveColumnId(order: string[], columnId: string, delta: -1 | 1): string[] {
  const from = order.indexOf(columnId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= order.length) {
    return [...order]
  }
  const next = [...order]
  const moving = next[from] as string
  next[from] = next[to] as string
  next[to] = moving
  return next
}

/**
 * Move a column id so it lands before the item currently at `insertBefore`
 * (`order.length` = the end). This is the drop rule for drag and drop, where
 * the drop target is measured against the list as it was before the move.
 */
export function moveColumnTo(order: string[], columnId: string, insertBefore: number): string[] {
  const from = order.indexOf(columnId)
  if (from < 0) {
    return [...order]
  }
  const next = order.filter((id) => id !== columnId)
  const to = Math.max(
    0,
    Math.min(insertBefore > from ? insertBefore - 1 : insertBefore, next.length),
  )
  next.splice(to, 0, columnId)
  return next
}

/** Every column id in display order, hidden ones included (the picker's list). */
export function fullColumnOrder<T>(columns: DataTableColumn<T>[], order: string[]): string[] {
  return resolveDataTableColumns(columns, order, []).map((column) => column.id)
}

export function toggleHiddenColumn(hidden: string[], columnId: string): string[] {
  return hidden.includes(columnId) ? hidden.filter((id) => id !== columnId) : [...hidden, columnId]
}

/** Apply `order` then `hidden` to the column defs (unknown ids ignored). */
export function resolveDataTableColumns<T>(
  columns: DataTableColumn<T>[],
  order: string[],
  hidden: string[],
): DataTableColumn<T>[] {
  const byId = new Map(columns.map((column) => [column.id, column]))
  const visible: DataTableColumn<T>[] = []
  for (const id of order) {
    const column = byId.get(id)
    if (column !== undefined && !hidden.includes(id)) {
      visible.push(column)
    }
  }
  for (const column of columns) {
    if (!order.includes(column.id) && !hidden.includes(column.id)) {
      visible.push(column)
    }
  }
  return visible
}

/* --------------------------------- table --------------------------------- */

/** Up/down reorder buttons in the column picker (the list reads top = left). */
const COLUMN_MOVE_CLASS =
  "flex h-7 w-7 items-center justify-center rounded-full fill-none stroke-current stroke-2 text-ink-muted transition-colors [stroke-linecap:round] [stroke-linejoin:round] hover:bg-surface-1 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong disabled:pointer-events-none disabled:opacity-25"

const ALIGN_CLASSES = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
} as const

/**
 * Generic CRM data table. Controlled (selection, sort, order, visibility,
 * pagination, editing) with uncontrolled fallbacks, so `rows` + `columns` +
 * `getRowId` alone render a working table. Loading renders `Skeleton` rows
 * preserving the column layout; empty renders `EmptyState`.
 */
export function DataTable<T>({
  rows,
  columns,
  getRowId,
  sort: sortProp,
  onSortChange,
  columnOrder: orderProp,
  onColumnOrderChange,
  hiddenColumns: hiddenProp,
  onHiddenColumnsChange,
  selectedIds: selectedProp,
  onSelectionChange,
  selectable = false,
  loading = false,
  skeletonRowCount = 5,
  empty,
  pagination,
  onPageChange,
  editingCell: editingProp,
  onEditingCellChange,
  onRowCommit,
  ariaLabel = "Data table",
  className,
  ref,
}: DataTableProps<T>): React.ReactElement {
  const [sort, setSort] = useControlledState<DataTableSort | null>(sortProp, null, onSortChange)
  const [order, setOrder] = useControlledState<string[]>(
    orderProp,
    columns.map((column) => column.id),
    onColumnOrderChange,
  )
  const [hidden, setHidden] = useControlledState<string[]>(hiddenProp, [], onHiddenColumnsChange)
  const [selected, setSelected] = useControlledState<string[]>(selectedProp, [], onSelectionChange)
  const [editing, setEditing] = useControlledState<DataTableEditingCell | null>(
    editingProp,
    null,
    onEditingCellChange,
  )
  const tableRef = React.useRef<HTMLTableElement | null>(null)

  const visibleColumns = React.useMemo(
    () => resolveDataTableColumns(columns, order, hidden),
    [columns, order, hidden],
  )
  const rowIds = React.useMemo(() => rows.map((row) => getRowId(row)), [rows, getRowId])
  const selectionState = getSelectionState(rowIds, selected)

  const moveFocus = (event: React.KeyboardEvent, row: number, col: number): void => {
    let nextRow = row
    let nextCol = col
    if (event.key === "ArrowDown") {
      nextRow += 1
    } else if (event.key === "ArrowUp") {
      nextRow -= 1
    } else if (event.key === "ArrowRight") {
      nextCol += 1
    } else if (event.key === "ArrowLeft") {
      nextCol -= 1
    } else {
      return
    }
    event.preventDefault()
    tableRef.current?.querySelector<HTMLElement>(`[data-cell="${nextRow}-${nextCol}"]`)?.focus()
  }

  const columnsRef = React.useRef<HTMLDetailsElement | null>(null)
  const [columnsOpen, setColumnsOpen] = React.useState(false)
  useDismiss(columnsOpen, [columnsRef], () => columnsRef.current?.removeAttribute("open"))

  // The picker lists columns in table order, so a move is visible right where
  // it was made. Moving re-inserts the row, which drops DOM focus; the effect
  // puts it back on the same arrow (or its twin once that end is reached).
  const pickerOrder = fullColumnOrder(columns, order)
  const defaultOrder = columns.map((column) => column.id)
  const reordered = pickerOrder.some((id, index) => id !== defaultOrder[index])
  const [moved, setMoved] = React.useState<{ id: string; dir: "up" | "down"; at: number } | null>(
    null,
  )
  const [drag, setDrag] = React.useState<{ id: string; before: number | null } | null>(null)
  const commitOrder = (next: string[], id: string, dir: "up" | "down" | null): void => {
    setOrder(next)
    setMoved(dir === null ? null : { id, dir, at: Date.now() })
  }
  React.useLayoutEffect(() => {
    if (moved === null) {
      return
    }
    const panel = columnsRef.current
    const twin = moved.dir === "up" ? "down" : "up"
    const button =
      panel?.querySelector<HTMLButtonElement>(`[data-move="${moved.id}:${moved.dir}"]:enabled`) ??
      panel?.querySelector<HTMLButtonElement>(`[data-move="${moved.id}:${twin}"]`)
    button?.focus({ preventScroll: true })
    button?.closest("[data-column-row]")?.scrollIntoView({ block: "nearest" })
    // The moved row's highlight fades out.
    const timer = window.setTimeout(() => setMoved(null), 700)
    return () => window.clearTimeout(timer)
  }, [moved])

  const selectionColumnWidth = selectable ? 1 : 0
  const totalColumns = visibleColumns.length + selectionColumnWidth

  return (
    <div ref={ref} data-slot="data-table" className={cn("flex flex-col gap-2", className)}>
      {/*
        `group relative` + `hidden group-open:flex` on the panel matters:
        the closed state of `<details>` hides its children through the UA
        stylesheet, but any explicit `display` utility on the panel wins and
        leaves the column picker permanently open and floating over the page.
      */}
      <details
        ref={columnsRef}
        onToggle={(event) => setColumnsOpen(event.currentTarget.open)}
        className="group relative self-end text-xs"
      >
        <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-pill bg-surface-1 px-3 text-[12px] font-semibold text-ink-secondary shadow-card ring-1 ring-border transition-colors hover:text-ink-primary group-open:bg-brand group-open:text-surface-1 group-open:ring-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong [&::-webkit-details-marker]:hidden">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            aria-hidden="true"
            className="h-3.5 w-3.5"
          >
            <path d="M4 6h16M4 12h10M4 18h6" />
          </svg>
          Columns
          {hidden.length > 0 ? (
            <span className="rounded-pill bg-volt px-1.5 text-[10.5px] font-bold leading-4 text-volt-ink">
              {columns.length - hidden.length}/{columns.length}
            </span>
          ) : null}
        </summary>
        <div className="absolute right-0 z-50 mt-2 hidden max-h-96 w-72 flex-col overflow-y-auto rounded-[20px] border border-border bg-surface-1 p-1.5 shadow-pop group-open:flex motion-safe:group-open:animate-pop-in">
          <div className="px-2.5 pb-1.5 pt-1">
            <div className="flex h-6 items-center justify-between gap-2">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                Show &amp; order columns
              </p>
              {reordered ? (
                <button
                  type="button"
                  onClick={() => commitOrder(defaultOrder, "", null)}
                  className="-mr-1.5 shrink-0 rounded-pill px-2 py-0.5 text-[11.5px] font-semibold text-ink-secondary transition-colors hover:bg-surface-2 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                >
                  Reset
                </button>
              ) : null}
            </div>
            <p className="text-[11.5px] font-medium text-ink-muted">
              Top is the left edge. Drag or use the arrows.
            </p>
          </div>
          <ol
            aria-label="Columns, left to right"
            onDragOver={(event) => {
              if (drag !== null) {
                event.preventDefault()
              }
            }}
            onDrop={(event) => {
              event.preventDefault()
              if (drag !== null && drag.before !== null) {
                commitOrder(moveColumnTo(pickerOrder, drag.id, drag.before), drag.id, null)
              }
              setDrag(null)
            }}
          >
            {pickerOrder.map((id, index) => {
              const column = columns.find((candidate) => candidate.id === id)
              if (column === undefined) {
                return null
              }
              const name = typeof column.header === "string" ? column.header : column.id
              const shown = !hidden.includes(id)
              const dragging = drag?.id === id
              const flash = moved?.id === id
              return (
                <li
                  key={id}
                  data-column-row=""
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move"
                    event.dataTransfer.setData("text/plain", id)
                    setDrag({ id, before: null })
                  }}
                  onDragOver={(event) => {
                    if (drag === null) {
                      return
                    }
                    const rect = event.currentTarget.getBoundingClientRect()
                    const before = event.clientY < rect.top + rect.height / 2 ? index : index + 1
                    if (before !== drag.before) {
                      setDrag({ id: drag.id, before })
                    }
                  }}
                  onDragEnd={() => setDrag(null)}
                  className={cn(
                    "group/col relative flex h-10 items-center gap-1 rounded-[12px] pl-1 pr-1 transition-colors duration-300 hover:bg-surface-2",
                    dragging && "opacity-40",
                    flash && "bg-volt-soft",
                  )}
                >
                  {drag !== null && !dragging && drag.before === index ? (
                    <span className="pointer-events-none absolute inset-x-2 -top-px h-0.5 rounded-full bg-brand" />
                  ) : null}
                  {drag !== null &&
                  !dragging &&
                  drag.before === index + 1 &&
                  index === pickerOrder.length - 1 ? (
                    <span className="pointer-events-none absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center text-ink-muted/60 transition-colors group-hover/col:text-ink-muted active:cursor-grabbing"
                  >
                    <svg viewBox="0 0 10 16" className="h-3.5 w-2.5 fill-current">
                      <circle cx="3" cy="3" r="1.3" />
                      <circle cx="7" cy="3" r="1.3" />
                      <circle cx="3" cy="8" r="1.3" />
                      <circle cx="7" cy="8" r="1.3" />
                      <circle cx="3" cy="13" r="1.3" />
                      <circle cx="7" cy="13" r="1.3" />
                    </svg>
                  </span>
                  <label
                    className={cn(
                      "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-[13px] font-medium",
                      shown ? "text-ink-primary" : "text-ink-muted",
                    )}
                  >
                    <Checkbox
                      checked={shown}
                      aria-label={`Show column ${id}`}
                      onChange={() => setHidden(toggleHiddenColumn(hidden, id))}
                    />
                    <span className="truncate">{name}</span>
                  </label>
                  <span className="flex shrink-0">
                    <Tooltip content="Move left">
                      <button
                        type="button"
                        data-move={`${id}:up`}
                        aria-label={`Move column ${id} left`}
                        disabled={index === 0}
                        onClick={() => commitOrder(moveColumnId(pickerOrder, id, -1), id, "up")}
                        className={COLUMN_MOVE_CLASS}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5">
                          <path d="m6 15 6-6 6 6" />
                        </svg>
                      </button>
                    </Tooltip>
                    <Tooltip content="Move right">
                      <button
                        type="button"
                        data-move={`${id}:down`}
                        aria-label={`Move column ${id} right`}
                        disabled={index === pickerOrder.length - 1}
                        onClick={() => commitOrder(moveColumnId(pickerOrder, id, 1), id, "down")}
                        className={COLUMN_MOVE_CLASS}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5">
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>
                    </Tooltip>
                  </span>
                </li>
              )
            })}
          </ol>
        </div>
      </details>

      {/*
        Mobile/responsive behavior lives entirely in these two lines, not a
        fork: `min-w-max` keeps columns at their natural (unsquished)
        width, so a phone viewport scrolls the table horizontally via the
        wrapper's `overflow-x-auto` instead of wrapping every cell's text
        into an unreadable stack. Every existing `<DataTable>` usage is
        unaffected — no props changed, this is pure CSS.
      */}
      <div className="overflow-x-auto rounded-card bg-surface-1 p-2 shadow-card">
        <table
          ref={tableRef}
          aria-label={ariaLabel}
          className="w-full min-w-max text-sm tabular-nums"
        >
          <thead>
            <tr className="bg-surface-2 [&>th:first-child]:rounded-l-[14px] [&>th:last-child]:rounded-r-[14px]">
              {selectable ? (
                <th scope="col" className="w-10 py-2.5 pl-3 pr-1">
                  <Checkbox
                    checked={selectionState === "all"}
                    indeterminate={selectionState === "some"}
                    aria-label="Select all rows"
                    onChange={() => setSelected(toggleAllSelected(selected, rowIds))}
                  />
                </th>
              ) : null}
              {visibleColumns.map((column) => {
                const active = sort?.columnId === column.id ? sort : null
                return (
                  <th
                    key={column.id}
                    scope="col"
                    style={column.width !== undefined ? { width: column.width } : undefined}
                    aria-sort={
                      active !== null
                        ? active.direction === "asc"
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                    className={cn(
                      "whitespace-nowrap px-4 py-3 text-[12px] font-medium text-ink-muted",
                      ALIGN_CLASSES[column.align ?? "left"],
                    )}
                  >
                    {column.sortable === true ? (
                      <button
                        type="button"
                        aria-label={`Sort by ${column.id}`}
                        onClick={() => setSort(nextSortDirection(sort, column.id))}
                        className="inline-flex items-center gap-1 rounded hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
                      >
                        {column.header}
                        <SortGlyph
                          direction={active?.direction ?? null}
                          className={active === null ? "opacity-60" : "text-ink-primary"}
                        />
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: skeletonRowCount }, (_, index) => (
                  <tr
                    key={`skeleton-${index}`}
                    className="h-[60px] border-b border-border last:border-0"
                  >
                    {selectable ? (
                      <td className="py-2 pl-3 pr-1">
                        <Skeleton className="h-4 w-4" />
                      </td>
                    ) : null}
                    {visibleColumns.map((column) => (
                      <td key={column.id} className="px-4 py-2">
                        <Skeleton className="h-4 w-full" />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row, rowIndex) => {
                  const rowId = getRowId(row)
                  const checked = selected.includes(rowId)
                  return (
                    <tr
                      key={rowId}
                      data-row-id={rowId}
                      aria-selected={selectable ? checked : undefined}
                      className={cn(
                        "h-[60px] border-b border-border transition-colors last:border-0 hover:bg-surface-2 [&>td:first-child]:rounded-l-[14px] [&>td:last-child]:rounded-r-[14px]",
                        checked && "bg-volt-soft hover:bg-volt-soft",
                      )}
                    >
                      {selectable ? (
                        <td className="py-2 pl-3 pr-1">
                          <Checkbox
                            checked={checked}
                            aria-label={`Select row ${rowId}`}
                            onChange={() => setSelected(toggleRowSelected(selected, rowId))}
                          />
                        </td>
                      ) : null}
                      {visibleColumns.map((column, colIndex) => {
                        const isEditing =
                          editing !== null &&
                          editing.rowId === rowId &&
                          editing.columnId === column.id
                        return (
                          <td
                            key={column.id}
                            tabIndex={0}
                            data-cell={`${rowIndex}-${colIndex}`}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Enter" &&
                                event.target === event.currentTarget &&
                                column.renderEdit !== undefined &&
                                !isEditing
                              ) {
                                event.preventDefault()
                                setEditing({ rowId, columnId: column.id })
                              } else if (event.key === "Escape" && isEditing) {
                                setEditing(null)
                              } else {
                                moveFocus(event, rowIndex, colIndex)
                              }
                            }}
                            onDoubleClick={() => {
                              if (column.renderEdit !== undefined) {
                                setEditing({ rowId, columnId: column.id })
                              }
                            }}
                            className={cn(
                              "whitespace-nowrap px-4 py-2.5 text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-strong",
                              ALIGN_CLASSES[column.align ?? "left"],
                            )}
                          >
                            {isEditing && column.renderEdit !== undefined
                              ? column.renderEdit({
                                  row,
                                  onCommit: (patch) => {
                                    onRowCommit?.(rowId, patch)
                                    setEditing(null)
                                  },
                                  onCancel: () => setEditing(null),
                                })
                              : column.accessor(row)}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
            {!loading && rows.length === 0 ? (
              <tr>
                <td colSpan={totalColumns} className="px-3 py-2">
                  {empty ?? (
                    <EmptyState
                      title="No results"
                      description="Try adjusting your search or filters."
                    />
                  )}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {pagination !== undefined ? (
        <nav
          aria-label="Table pagination"
          className="flex items-center justify-between px-1 text-[12px]"
        >
          <span className="text-ink-muted">{pagination.limit} per page</span>
          <span className="flex items-center gap-1">
            {pagination.cursor !== null ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onPageChange?.(null)}
              >
                First page
              </Button>
            ) : null}
            {pagination.nextCursor !== null ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onPageChange?.(pagination.nextCursor)}
              >
                Next
              </Button>
            ) : null}
          </span>
        </nav>
      ) : null}
    </div>
  )
}
