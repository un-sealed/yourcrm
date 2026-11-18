import * as React from "react"
import { floatingPanelClass, useAnchoredPopover, useDismiss } from "./floating"
import { cn } from "./utils"

export interface ComboboxOption {
  value: string
  label: string
  disabled?: boolean
}

export interface ComboboxProps {
  value: string | null
  onValueChange: (value: string | null) => void
  options: ComboboxOption[]
  open?: boolean
  onOpenChange?: (open: boolean) => void
  search?: string
  onSearchChange?: (search: string) => void
  placeholder?: string
  emptyLabel?: string
  label?: string
  inputId?: string
  className?: string
}

/** Case-insensitive substring filter shared by every combobox instance. */
export function filterComboboxOptions(options: ComboboxOption[], search: string): ComboboxOption[] {
  const query = search.trim().toLowerCase()
  if (query === "") {
    return options
  }
  return options.filter((option) => option.label.toLowerCase().includes(query))
}

let comboboxCounter = 0

function nextComboboxId(): string {
  comboboxCounter += 1
  return `combobox-${comboboxCounter}`
}

function useControlledState<T>(
  controlled: T | undefined,
  defaultValue: T,
  onChange?: (value: T) => void,
): [T, (value: T) => void] {
  const [internal, setInternal] = React.useState<T>(defaultValue)
  const value = controlled === undefined ? internal : controlled
  const set = React.useCallback(
    (next: T) => {
      if (controlled === undefined) {
        setInternal(next)
      }
      onChange?.(next)
    },
    [controlled, onChange],
  )
  return [value, set]
}

/**
 * Filterable option picker. Fully controlled when `open`/`search` are
 * provided; otherwise manages its own open/search state and only `value` +
 * `onValueChange` are required.
 */
export function Combobox({
  value,
  onValueChange,
  options,
  open: openProp,
  onOpenChange,
  search: searchProp,
  onSearchChange,
  placeholder = "Search…",
  emptyLabel = "No results found.",
  label,
  inputId,
  className,
}: ComboboxProps): React.ReactElement {
  const [open, setOpen] = useControlledState(openProp, false, onOpenChange)
  const [search, setSearch] = useControlledState(searchProp, "", onSearchChange)
  const [highlighted, setHighlighted] = React.useState(0)
  const listId = React.useMemo(() => nextComboboxId(), [])
  const filtered = React.useMemo(() => filterComboboxOptions(options, search), [options, search])
  const selected = options.find((option) => option.value === value) ?? null
  const anchorRef = React.useRef<HTMLDivElement | null>(null)
  const popoverRef = React.useRef<HTMLUListElement | null>(null)
  useDismiss(open, [anchorRef, popoverRef], () => setOpen(false))
  useAnchoredPopover({ open, anchorRef, popoverRef, matchWidth: true })

  const choose = (option: ComboboxOption): void => {
    if (option.disabled === true) {
      return
    }
    onValueChange(option.value)
    setSearch("")
    setOpen(false)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "ArrowDown" || (event.key === "ArrowUp" && open)) {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      const enabled = filtered.filter((option) => option.disabled !== true)
      if (enabled.length === 0) {
        return
      }
      const delta = event.key === "ArrowDown" ? 1 : -1
      setHighlighted((current) => (current + delta + enabled.length) % enabled.length)
    } else if (event.key === "Enter") {
      const enabled = filtered.filter((option) => option.disabled !== true)
      const current = enabled[highlighted]
      if (open && current !== undefined) {
        event.preventDefault()
        choose(current)
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.preventDefault()
        setOpen(false)
      } else {
        setSearch("")
      }
    }
  }

  const highlightedOption = filtered.filter((option) => option.disabled !== true)[highlighted]

  return (
    <div
      ref={anchorRef}
      data-slot="combobox"
      data-has-value={selected !== null || undefined}
      className={cn("relative", className)}
    >
      {label !== undefined ? (
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
      ) : null}
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        aria-hidden="true"
        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        id={inputId}
        role="combobox"
        type="text"
        autoComplete="off"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && highlightedOption !== undefined
            ? `${listId}-${highlightedOption.value}`
            : undefined
        }
        placeholder={selected?.label ?? placeholder}
        value={search}
        onChange={(event) => {
          setSearch(event.currentTarget.value)
          setHighlighted(0)
          if (!open) {
            setOpen(true)
          }
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        className={cn(
          "h-10 w-full rounded-ctl border border-border bg-surface-1 pl-10 pr-9 text-sm text-ink-primary transition-[border-color,box-shadow] hover:border-border-strong",
          selected !== null ? "placeholder:text-ink-primary" : "placeholder:text-ink-muted",
          "focus-visible:border-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/10 focus-visible:placeholder:text-ink-muted",
        )}
      />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted transition-transform duration-200",
          open && "rotate-180",
        )}
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
      {open ? (
        <ul
          ref={popoverRef}
          id={listId}
          role="listbox"
          popover="manual"
          aria-label={label ?? "Options"}
          className={cn(floatingPanelClass, "max-h-72 overscroll-contain")}
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-[13px] text-ink-muted">{emptyLabel}</li>
          ) : (
            filtered.map((option, index) => {
              const enabledIndex = filtered
                .filter((candidate) => candidate.disabled !== true)
                .findIndex((candidate) => candidate.value === option.value)
              const active = enabledIndex === highlighted
              const isSelected = option.value === value
              return (
                <li
                  key={option.value}
                  id={`${listId}-${option.value}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled === true || undefined}
                  data-index={index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                  onMouseEnter={() => {
                    if (enabledIndex >= 0) {
                      setHighlighted(enabledIndex)
                    }
                  }}
                  className={cn(
                    "flex min-h-9 cursor-pointer items-center gap-3 rounded-[12px] px-3 py-2 text-sm text-ink-primary transition-colors duration-75",
                    active && "bg-surface-2",
                    isSelected && "font-semibold",
                    option.disabled === true && "cursor-not-allowed opacity-40",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full",
                      isSelected && "bg-volt text-volt-ink",
                    )}
                  >
                    {isSelected ? (
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-3 w-3"
                      >
                        <path d="m5 12 5 5 9-10" />
                      </svg>
                    ) : null}
                  </span>
                </li>
              )
            })
          )}
        </ul>
      ) : null}
    </div>
  )
}
