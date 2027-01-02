import * as React from "react"
import { floatingPanelClass, typeaheadIndex, useAnchoredPopover, useDismiss } from "./floating"
import { cn } from "./utils"

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  /** Secondary line under the label in the open list. */
  description?: string
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  options?: SelectOption[]
  placeholder?: string
  invalid?: boolean
  className?: string
}

/** An entry of the open list: an option plus the group it sits in. */
export interface SelectListOption extends SelectOption {
  group?: string
  placeholder?: boolean
}

/** Lists longer than this get a filter field at the top. */
export const SELECT_SEARCH_THRESHOLD = 8

function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(textOf).join("")
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return textOf(node.props.children)
  }
  return ""
}

function collectChildren(
  children: React.ReactNode,
  group: string | undefined,
  out: SelectListOption[],
): void {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) {
      return
    }
    const props = child.props as {
      value?: string | number
      label?: string
      disabled?: boolean
      children?: React.ReactNode
    }
    if (child.type === React.Fragment) {
      collectChildren(props.children, group, out)
    } else if (child.type === "optgroup") {
      collectChildren(props.children, props.label, out)
    } else if (child.type === "option") {
      const label = props.label ?? textOf(props.children)
      out.push({
        value: props.value === undefined ? label : String(props.value),
        label,
        disabled: props.disabled === true,
        group,
      })
    }
  })
}

/**
 * Everything the open list shows, in native order: the placeholder entry
 * (selectable only when the native one would be), then `options` or the
 * `<option>` / `<optgroup>` children.
 */
export function collectSelectOptions({
  options,
  children,
  placeholder,
  required,
  value,
}: {
  options?: SelectOption[]
  children?: React.ReactNode
  placeholder?: string
  required?: boolean
  value?: unknown
}): SelectListOption[] {
  const out: SelectListOption[] = []
  if (placeholder !== undefined) {
    out.push({
      value: "",
      label: placeholder,
      disabled: required === true || value === undefined,
      placeholder: true,
    })
  }
  if (options !== undefined) {
    out.push(...options)
  } else {
    collectChildren(children, undefined, out)
  }
  return out
}

/** The option the closed trigger shows, mirroring native selectedness. */
export function selectedOptionOf(
  list: SelectListOption[],
  value: string,
): SelectListOption | undefined {
  return (
    list.find((option) => option.value === value) ??
    list.find((option) => option.disabled !== true) ??
    list[0]
  )
}

/** Case-insensitive label/description match; the placeholder never matches. */
export function filterSelectOptions(list: SelectListOption[], query: string): SelectListOption[] {
  const q = query.trim().toLowerCase()
  if (q === "") {
    return list
  }
  return list.filter(
    (option) =>
      option.placeholder !== true &&
      (option.label.toLowerCase().includes(q) ||
        (option.description ?? "").toLowerCase().includes(q)),
  )
}

function nextEnabled(list: SelectListOption[], from: number, step: 1 | -1): number {
  for (let i = from; i >= 0 && i < list.length; i += step) {
    if (list[i]?.disabled !== true) {
      return i
    }
  }
  return -1
}

const OPEN_KEYS = new Set(["ArrowDown", "ArrowUp", "Enter", " ", "F4"])

/**
 * Select with a styled popover list. A real `<select>` stays underneath,
 * transparent and covering the trigger: it owns the value, the label, form
 * submission and change events (so every `onChange` and e2e `selectOption`
 * keeps working), and on touch devices it still opens the platform picker.
 * With a mouse or the keyboard the styled list opens instead. Accepts either
 * `options` or `children` (`<option>` / `<optgroup>`).
 */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { options, placeholder, invalid = false, className, children, ...props },
  ref,
) {
  const { onChange, onMouseDown, onPointerDown, onKeyDown, ...selectProps } = props
  const id = React.useId()
  const listId = `${id}-list`
  const selectRef = React.useRef<HTMLSelectElement | null>(null)
  const anchorRef = React.useRef<HTMLDivElement | null>(null)
  const popoverRef = React.useRef<HTMLDivElement | null>(null)
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const pointerType = React.useRef("mouse")
  const typed = React.useRef({ text: "", at: 0 })

  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [active, setActive] = React.useState(-1)
  const [uncontrolled, setUncontrolled] = React.useState(
    props.defaultValue === undefined ? "" : String(props.defaultValue),
  )
  const [listLabel, setListLabel] = React.useState("Options")

  const all = React.useMemo(
    () =>
      collectSelectOptions({
        options,
        children,
        placeholder,
        required: props.required,
        value: props.value,
      }),
    [options, children, placeholder, props.required, props.value],
  )
  const value = props.value === undefined ? uncontrolled : String(props.value)
  const selected = selectedOptionOf(all, value)
  const visible = React.useMemo(() => filterSelectOptions(all, query), [all, query])
  const searchable = all.length > SELECT_SEARCH_THRESHOLD

  // An uncontrolled select starts on whatever the browser picked.
  React.useLayoutEffect(() => {
    if (props.value === undefined && selectRef.current !== null) {
      setUncontrolled(selectRef.current.value)
    }
    // Mount only: later changes arrive through the change event.
  }, [])

  const setRefs = React.useCallback(
    (node: HTMLSelectElement | null) => {
      selectRef.current = node
      if (typeof ref === "function") {
        ref(node)
      } else if (ref !== null) {
        ref.current = node
      }
    },
    [ref],
  )

  const close = React.useCallback((returnFocus: boolean) => {
    setOpen(false)
    setQuery("")
    if (returnFocus) {
      selectRef.current?.focus({ preventScroll: true })
    }
  }, [])

  const openList = (): void => {
    const current = all.findIndex((option) => option === selected)
    setActive(current >= 0 && all[current]?.disabled !== true ? current : nextEnabled(all, 0, 1))
    setQuery("")
    const labelled =
      props["aria-label"] ?? selectRef.current?.labels?.[0]?.textContent?.trim() ?? ""
    setListLabel(labelled === "" ? "Options" : labelled)
    setOpen(true)
  }

  const commit = (option: SelectListOption | undefined): void => {
    const select = selectRef.current
    if (option === undefined || option.disabled === true || select === null) {
      return
    }
    if (select.value !== option.value) {
      // Set through the prototype setter so React sees a real change, then
      // fire the event every `onChange` listens for.
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(
        select,
        option.value,
      )
      select.dispatchEvent(new Event("change", { bubbles: true }))
    }
    close(true)
  }

  useDismiss(open, [anchorRef, popoverRef], () => close(false))
  useAnchoredPopover({ open, anchorRef, popoverRef, matchWidth: true })

  React.useEffect(() => {
    if (!open) {
      return
    }
    ;(searchable ? searchRef.current : listRef.current)?.focus({ preventScroll: true })
  }, [open, searchable])

  React.useEffect(() => {
    if (open && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" })
    }
  }, [open, active, listId])

  const handleListKey = (event: React.KeyboardEvent<HTMLElement>): void => {
    const inSearch = event.currentTarget === searchRef.current
    const move = (to: number, step: 1 | -1): void => {
      const target = nextEnabled(visible, Math.max(0, Math.min(visible.length - 1, to)), step)
      if (target >= 0) {
        setActive(target)
      }
    }
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault()
        move(active + 1, 1)
        return
      case "ArrowUp":
        event.preventDefault()
        move(active - 1, -1)
        return
      case "PageDown":
        event.preventDefault()
        move(active + 8, 1)
        return
      case "PageUp":
        event.preventDefault()
        move(active - 8, -1)
        return
      case "Home":
      case "End":
        if (!inSearch) {
          event.preventDefault()
          if (event.key === "Home") move(0, 1)
          else move(visible.length - 1, -1)
        }
        return
      case "Enter":
        event.preventDefault()
        commit(visible[active])
        return
      case "Escape":
        event.preventDefault()
        event.stopPropagation()
        close(true)
        return
      case "Tab":
        close(false)
        return
      case " ":
        if (!inSearch) {
          event.preventDefault()
          commit(visible[active])
        }
        return
      default:
        if (!inSearch && event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
          const now = Date.now()
          const text = now - typed.current.at < 600 ? typed.current.text + event.key : event.key
          typed.current = { text, at: now }
          const from = text.length > 1 ? active - 1 : active
          const hit = typeaheadIndex(
            visible.map((option) => (option.disabled === true ? "" : option.label)),
            text,
            from,
          )
          if (hit >= 0) {
            setActive(hit)
          }
        }
    }
  }

  if (props.multiple === true) {
    return (
      <select
        ref={setRefs}
        data-slot="select"
        aria-invalid={invalid || undefined}
        className={cn(
          "w-full rounded-ctl border border-border bg-surface-1 p-1.5 text-sm text-ink-primary",
          "focus-visible:border-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/10",
          className,
        )}
        {...props}
      >
        {options !== undefined
          ? options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))
          : children}
      </select>
    )
  }

  const showingPlaceholder = selected?.placeholder === true

  return (
    <div
      ref={anchorRef}
      data-slot="select"
      data-open={open || undefined}
      className={cn(
        "relative inline-flex h-10 w-full min-w-0 items-center gap-2 rounded-ctl border bg-surface-1 pl-3.5 pr-3 text-left text-sm text-ink-primary transition-[border-color,box-shadow,background-color] hover:border-border-strong",
        "focus-within:border-brand focus-within:ring-4 focus-within:ring-brand/10",
        invalid ? "border-bad focus-within:border-bad focus-within:ring-bad/10" : "border-border",
        props.disabled === true && "pointer-events-none opacity-50",
        className,
      )}
    >
      <span className={cn("min-w-0 flex-1 truncate", showingPlaceholder && "text-ink-muted")}>
        {selected?.label ?? ""}
      </span>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={cn(
          "h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200",
          open && "rotate-180 text-ink-primary",
        )}
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
      <select
        ref={setRefs}
        aria-invalid={invalid || undefined}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        {...selectProps}
        onChange={(event) => {
          setUncontrolled(event.currentTarget.value)
          onChange?.(event)
        }}
        onPointerDown={(event) => {
          pointerType.current = event.pointerType
          onPointerDown?.(event)
        }}
        onMouseDown={(event) => {
          onMouseDown?.(event)
          if (event.defaultPrevented || pointerType.current === "touch") {
            return
          }
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          if (open) close(false)
          else openList()
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (event.defaultPrevented) {
            return
          }
          if (OPEN_KEYS.has(event.key) || (event.altKey && event.key === "ArrowDown")) {
            event.preventDefault()
            openList()
          }
        }}
        // Transparent but present: 16px text stops iOS zooming on focus.
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-[inherit] text-base opacity-0 focus:outline-none disabled:cursor-not-allowed"
      >
        {placeholder !== undefined ? (
          <option value="" disabled={props.required === true || props.value === undefined}>
            {placeholder}
          </option>
        ) : null}
        {options !== undefined
          ? options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))
          : children}
      </select>

      {open ? (
        <div
          ref={popoverRef}
          popover="manual"
          className={cn(
            floatingPanelClass,
            "flex max-h-[min(22rem,calc(100vh-1rem))] max-w-[min(26rem,calc(100vw-1rem))] flex-col overflow-hidden p-0 text-sm font-normal normal-case tracking-normal",
          )}
        >
          {searchable ? (
            <div className="border-b border-border p-1.5">
              <label className="flex h-9 items-center gap-2 rounded-[12px] bg-surface-2 px-3 text-ink-muted">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <input
                  ref={searchRef}
                  type="text"
                  role="combobox"
                  aria-label={`Filter ${listLabel}`}
                  aria-controls={listId}
                  aria-expanded="true"
                  aria-autocomplete="list"
                  aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                  autoComplete="off"
                  placeholder="Type to filter…"
                  value={query}
                  onChange={(event) => {
                    const next = event.currentTarget.value
                    setQuery(next)
                    setActive(nextEnabled(filterSelectOptions(all, next), 0, 1))
                  }}
                  onKeyDown={handleListKey}
                  className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-ink-primary outline-none placeholder:text-ink-muted"
                />
              </label>
            </div>
          ) : null}
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={listLabel}
            aria-activedescendant={!searchable && active >= 0 ? `${listId}-${active}` : undefined}
            onKeyDown={handleListKey}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 outline-none"
          >
            {visible.map((option, index) => {
              const isSelected = option === selected && !option.placeholder
              const heading =
                option.group !== undefined && option.group !== visible[index - 1]?.group
                  ? option.group
                  : null
              return (
                <React.Fragment key={`${option.group ?? ""}:${option.value}:${index}`}>
                  {heading !== null ? (
                    <div
                      role="presentation"
                      className="px-3 pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-muted first:pt-1"
                    >
                      {heading}
                    </div>
                  ) : null}
                  <div
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={option.disabled === true || undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseMove={() => {
                      if (option.disabled !== true && active !== index) setActive(index)
                    }}
                    onClick={() => commit(option)}
                    className={cn(
                      "flex min-h-9 cursor-pointer select-none items-center gap-3 rounded-[12px] px-3 py-2 transition-colors duration-75",
                      index === active && "bg-surface-2",
                      isSelected && "font-semibold",
                      option.placeholder === true && "text-ink-muted",
                      option.disabled === true && "cursor-not-allowed opacity-40",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.description !== undefined ? (
                        <span className="block truncate text-xs font-normal text-ink-muted">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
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
                  </div>
                </React.Fragment>
              )
            })}
            {visible.length === 0 ? (
              <p className="px-3 py-6 text-center text-[13px] text-ink-muted">
                No matches for “{query.trim()}”
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
})
