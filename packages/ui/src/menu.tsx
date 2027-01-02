"use client"

import * as React from "react"
import { floatingPanelClass, typeaheadIndex, useAnchoredPopover, useDismiss } from "./floating"
import { cn } from "./utils"

export type MenuTone = "default" | "night"

export interface MenuTriggerProps {
  ref: React.Ref<HTMLButtonElement>
  "aria-haspopup": "menu"
  "aria-expanded": boolean
  "aria-controls": string | undefined
  "data-open": true | undefined
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
}

export interface MenuProps {
  /** Renders the button that opens the menu; spread the props onto it. */
  trigger: (props: MenuTriggerProps, open: boolean) => React.ReactElement
  /** Accessible name of the menu. */
  label: string
  children: React.ReactNode
  align?: "start" | "end"
  /** `night` matches the dark sidebar. */
  tone?: MenuTone
  /** At least as wide as the trigger. */
  matchWidth?: boolean
  /** Panel classes, e.g. a width. */
  className?: string
}

interface MenuContextValue {
  close: (returnFocus: boolean) => void
  tone: MenuTone
}

const MenuContext = React.createContext<MenuContextValue>({
  close: () => undefined,
  tone: "default",
})

function itemsOf(panel: HTMLElement | null): HTMLElement[] {
  if (panel === null) {
    return []
  }
  return Array.from(
    panel.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'),
  )
}

/**
 * Dropdown menu: a trigger plus a floating panel of `MenuItem`s. Arrow keys,
 * Home/End and type-ahead move between items, Escape returns focus to the
 * trigger, and a press outside closes it. The panel lives in the top layer
 * (see `useAnchoredPopover`), so no container can clip it.
 */
export function Menu({
  trigger,
  label,
  children,
  align = "start",
  tone = "default",
  matchWidth = false,
  className,
}: MenuProps): React.ReactElement {
  const id = React.useId()
  const [open, setOpen] = React.useState(false)
  const [focusOnOpen, setFocusOnOpen] = React.useState<"panel" | "first" | "last">("panel")
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const typed = React.useRef({ text: "", at: 0 })

  const close = React.useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) {
      triggerRef.current?.focus({ preventScroll: true })
    }
  }, [])

  const show = (focus: "panel" | "first" | "last"): void => {
    setFocusOnOpen(focus)
    setOpen(true)
  }

  useDismiss(open, [triggerRef, panelRef], () => close(false))
  useAnchoredPopover({
    open,
    anchorRef: triggerRef,
    popoverRef: panelRef,
    align,
    offset: 8,
    matchWidth,
  })

  React.useEffect(() => {
    if (!open) {
      return
    }
    const items = itemsOf(panelRef.current)
    const target =
      focusOnOpen === "first" ? items[0] : focusOnOpen === "last" ? items.at(-1) : panelRef.current
    target?.focus({ preventScroll: true })
  }, [open, focusOnOpen])

  const onPanelKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = itemsOf(panelRef.current)
    const current = items.indexOf(document.activeElement as HTMLElement)
    const focusAt = (index: number): void => {
      items[(index + items.length) % items.length]?.focus({ preventScroll: true })
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      focusAt(current + 1)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      focusAt(current < 0 ? items.length - 1 : current - 1)
    } else if (event.key === "Home") {
      event.preventDefault()
      focusAt(0)
    } else if (event.key === "End") {
      event.preventDefault()
      focusAt(items.length - 1)
    } else if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      close(true)
    } else if (event.key === "Tab") {
      close(false)
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && event.key !== " ") {
      const now = Date.now()
      const text = now - typed.current.at < 600 ? typed.current.text + event.key : event.key
      typed.current = { text, at: now }
      const from = text.length > 1 ? current - 1 : current
      const hit = typeaheadIndex(
        items.map((item) => item.textContent?.trim() ?? ""),
        text,
        from,
      )
      if (hit >= 0) {
        focusAt(hit)
      }
    }
  }

  const triggerProps: MenuTriggerProps = {
    ref: triggerRef,
    "aria-haspopup": "menu",
    "aria-expanded": open,
    "aria-controls": open ? id : undefined,
    "data-open": open || undefined,
    // `detail === 0` is a keyboard-made click (Enter / Space).
    onClick: (event) => (open ? close(false) : show(event.detail === 0 ? "first" : "panel")),
    onKeyDown: (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault()
        show(event.key === "ArrowDown" ? "first" : "last")
      }
    },
  }

  return (
    <MenuContext.Provider value={{ close, tone }}>
      {trigger(triggerProps, open)}
      {open ? (
        <div
          ref={panelRef}
          id={id}
          popover="manual"
          role="menu"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
          className={cn(
            floatingPanelClass,
            "max-h-[min(32rem,calc(100vh-1rem))] w-60 max-w-[calc(100vw-1rem)]",
            tone === "night" && "border-nav-border bg-night-2 text-nav-ink",
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </MenuContext.Provider>
  )
}

export interface MenuItemProps {
  children: React.ReactNode
  /** An icon (16px svg); shown in a disc that lights up volt when focused. */
  icon?: React.ReactNode
  description?: React.ReactNode
  /** Keyboard hint shown at the end, e.g. "⌘K". */
  shortcut?: string
  tone?: "default" | "danger"
  disabled?: boolean
  onSelect?: () => void
  href?: string
  /** Element or component to render, e.g. Next's `Link` for client routing. */
  as?: React.ElementType
  className?: string
}

/** One row of a `Menu`: a link (with `href`) or a button. */
export function MenuItem({
  children,
  icon,
  description,
  shortcut,
  tone = "default",
  disabled = false,
  onSelect,
  href,
  as,
  className,
}: MenuItemProps): React.ReactElement {
  const menu = React.useContext(MenuContext)
  const Component: React.ElementType = as ?? (href !== undefined ? "a" : "button")
  const night = menu.tone === "night"
  const danger = tone === "danger"

  return (
    <Component
      {...(href !== undefined ? { href } : { type: "button" })}
      role="menuitem"
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      onClick={(event: React.MouseEvent) => {
        if (disabled) {
          event.preventDefault()
          return
        }
        onSelect?.()
        menu.close(href === undefined)
      }}
      onMouseMove={(event: React.MouseEvent<HTMLElement>) => {
        if (!disabled && document.activeElement !== event.currentTarget) {
          event.currentTarget.focus({ preventScroll: true })
        }
      }}
      className={cn(
        "group/item flex w-full items-center gap-3 rounded-[14px] text-left text-[13.5px] font-semibold outline-none transition-colors duration-75",
        icon !== undefined ? "px-2 py-1.5" : "px-3 py-2",
        night
          ? "text-nav-ink-2 focus:bg-nav-hover focus:text-nav-ink"
          : danger
            ? "text-bad focus:bg-bad-soft"
            : "text-ink-primary focus:bg-surface-2",
        disabled && "cursor-not-allowed opacity-40",
        className,
      )}
    >
      {icon !== undefined ? (
        <span
          aria-hidden="true"
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-75 [&_svg]:h-4 [&_svg]:w-4",
            night
              ? "bg-white/[0.06] text-nav-ink-2 group-focus/item:bg-volt group-focus/item:text-volt-ink"
              : danger
                ? "bg-bad-soft text-bad group-focus/item:bg-bad group-focus/item:text-surface-1"
                : "bg-surface-2 text-ink-secondary group-focus/item:bg-volt group-focus/item:text-volt-ink",
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{children}</span>
        {description !== undefined ? (
          <span
            className={cn(
              "block truncate text-xs font-medium",
              night ? "text-nav-ink-muted" : danger ? "text-bad/70" : "text-ink-muted",
            )}
          >
            {description}
          </span>
        ) : null}
      </span>
      {shortcut !== undefined ? (
        <kbd
          className={cn(
            "shrink-0 rounded-[6px] border px-1.5 py-px font-sans text-[11px] font-semibold",
            night ? "border-nav-border text-nav-ink-muted" : "border-border text-ink-muted",
          )}
        >
          {shortcut}
        </kbd>
      ) : null}
    </Component>
  )
}

/** Small uppercase heading over a run of items. */
export function MenuLabel({ children }: { children: React.ReactNode }): React.ReactElement {
  const { tone } = React.useContext(MenuContext)
  return (
    <p
      role="presentation"
      className={cn(
        "px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.14em]",
        tone === "night" ? "text-nav-ink-muted" : "text-ink-muted",
      )}
    >
      {children}
    </p>
  )
}

export function MenuSeparator(): React.ReactElement {
  const { tone } = React.useContext(MenuContext)
  return (
    <div
      role="separator"
      className={cn("-mx-1.5 my-1.5 h-px", tone === "night" ? "bg-nav-border" : "bg-border")}
    />
  )
}
