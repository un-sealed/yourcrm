import * as React from "react"
import { Button } from "./button"
import { TextField } from "./text-field"
import { cn } from "./utils"

export interface SavedView {
  id: string
  name: string
}

export interface SavedViewsProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onSelect"> {
  views: SavedView[]
  activeId: string | null
  onSelect: (id: string) => void
  onCreate: (name: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  className?: string
}

function readNamedInput(form: HTMLFormElement, name: string): string {
  const field = form.elements.namedItem(name)
  if (typeof HTMLInputElement !== "undefined" && field instanceof HTMLInputElement) {
    return field.value
  }
  const maybe = field as { value?: unknown } | null
  return typeof maybe?.value === "string" ? maybe.value : ""
}

/**
 * Named view chips with create/rename/delete. Forms are uncontrolled so the
 * component stays hook-free; drafts live in the DOM until submitted.
 */
export const SavedViews = React.forwardRef<HTMLDivElement, SavedViewsProps>(function SavedViews(
  { views, activeId, onSelect, onCreate, onRename, onDelete, className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      data-slot="saved-views"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
      {...props}
    >
      {views.map((view) => {
        const active = view.id === activeId
        return (
          <span
            key={view.id}
            className={cn(
              "inline-flex h-8 items-center gap-0.5 rounded-pill transition-colors",
              active
                ? "bg-brand text-surface-1"
                : "bg-surface-1 text-ink-primary shadow-card ring-1 ring-border hover:bg-surface-2",
            )}
          >
            <button
              type="button"
              aria-pressed={active}
              aria-label={`Apply view ${view.name}`}
              onClick={() => onSelect(view.id)}
              className={cn(
                "rounded-pill px-3 py-1 text-[12px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
              )}
            >
              {view.name}
            </button>
            <details className="relative">
              <summary
                aria-label={`Rename view ${view.name}`}
                className="flex h-6 w-6 cursor-pointer list-none items-center justify-center rounded-full opacity-60 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong [&::-webkit-details-marker]:hidden"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="h-3 w-3"
                >
                  <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />
                </svg>
              </summary>
              <form
                className="absolute left-0 top-full z-50 mt-2 flex items-center gap-1.5 rounded-[18px] border border-border bg-surface-1 p-2 text-ink-primary shadow-pop motion-safe:animate-pop-in"
                onSubmit={(event) => {
                  event.preventDefault()
                  const next = readNamedInput(event.currentTarget, "view-name").trim()
                  if (next !== "") {
                    onRename(view.id, next)
                  }
                  const details = event.currentTarget.closest("details")
                  if (details !== null) {
                    details.removeAttribute("open")
                  }
                }}
              >
                <TextField
                  name="view-name"
                  defaultValue={view.name}
                  aria-label={`New name for ${view.name}`}
                  className="h-8 w-36 text-[13px]"
                />
                <Button type="submit" size="sm">
                  Save
                </Button>
              </form>
            </details>
            <button
              type="button"
              aria-label={`Delete view ${view.name}`}
              onClick={() => onDelete(view.id)}
              className="mr-0.5 flex h-6 w-6 items-center justify-center rounded-full opacity-60 transition-opacity hover:text-bad hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.4}
                strokeLinecap="round"
                aria-hidden="true"
                className="h-3 w-3"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </span>
        )
      })}
      <form
        aria-label="Create view"
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault()
          const name = readNamedInput(event.currentTarget, "new-view-name").trim()
          if (name !== "") {
            onCreate(name)
            event.currentTarget.reset()
          }
        }}
      >
        <TextField
          name="new-view-name"
          placeholder="Save current view…"
          aria-label="New view name"
          className="h-8 w-44 rounded-pill text-[13px]"
        />
        <Button type="submit" variant="outline" size="sm">
          Save view
        </Button>
      </form>
    </div>
  )
})
