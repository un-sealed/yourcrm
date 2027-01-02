import * as React from "react"
import { cn } from "./utils"

export type TooltipSide = "top" | "bottom" | "left" | "right"

export interface TooltipPlacement {
  side: TooltipSide
  top: number
  left: number
  /** Arrow centre along the tooltip edge that faces the trigger, in px. */
  arrow: number
}

interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

const VIEWPORT_MARGIN = 8
/** Keeps the arrow off the rounded corners. */
const ARROW_INSET = 12

const OPPOSITE: Record<TooltipSide, TooltipSide> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(value, Math.max(min, max)))

/**
 * Where a tooltip of `size` goes around `anchor`: the preferred side when it
 * fits, else the opposite side, else the cross axis. Always centred on the
 * trigger, clamped into the viewport, with the arrow still pointing at the
 * trigger's centre. Pure so it can be tested.
 */
export function placeTooltip(
  anchor: Box,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  preferred: TooltipSide,
  offset: number,
): TooltipPlacement {
  const room: Record<TooltipSide, number> = {
    top: anchor.top - offset - VIEWPORT_MARGIN,
    bottom: viewport.height - anchor.bottom - offset - VIEWPORT_MARGIN,
    left: anchor.left - offset - VIEWPORT_MARGIN,
    right: viewport.width - anchor.right - offset - VIEWPORT_MARGIN,
  }
  const fits = (side: TooltipSide): boolean =>
    room[side] >= (side === "top" || side === "bottom" ? size.height : size.width)
  const cross: TooltipSide[] =
    preferred === "top" || preferred === "bottom" ? ["right", "left"] : ["top", "bottom"]
  const side =
    [preferred, OPPOSITE[preferred], ...cross].find((candidate) => fits(candidate)) ?? preferred

  const centerX = (anchor.left + anchor.right) / 2
  const centerY = (anchor.top + anchor.bottom) / 2
  if (side === "top" || side === "bottom") {
    const left = clamp(
      centerX - size.width / 2,
      VIEWPORT_MARGIN,
      viewport.width - size.width - VIEWPORT_MARGIN,
    )
    return {
      side,
      left,
      top: side === "top" ? anchor.top - offset - size.height : anchor.bottom + offset,
      arrow: clamp(centerX - left, ARROW_INSET, size.width - ARROW_INSET),
    }
  }
  const top = clamp(
    centerY - size.height / 2,
    VIEWPORT_MARGIN,
    viewport.height - size.height - VIEWPORT_MARGIN,
  )
  return {
    side,
    top,
    left: side === "left" ? anchor.left - offset - size.width : anchor.right + offset,
    arrow: clamp(centerY - top, ARROW_INSET, size.height - ARROW_INSET),
  }
}

/** Keys as written, e.g. "Ctrl K" → ["Ctrl", "K"]. */
export function shortcutKeys(shortcut: string | string[] | undefined): string[] {
  if (shortcut === undefined) {
    return []
  }
  return (Array.isArray(shortcut) ? shortcut : shortcut.split(/\s+/)).filter((key) => key !== "")
}

/** Arrow placement per side: which edge it sits on, and the axis it slides along. */
const ARROW_CLASS: Record<TooltipSide, string> = {
  top: "top-full -translate-x-1/2 -translate-y-1/2",
  bottom: "bottom-full -translate-x-1/2 translate-y-1/2",
  left: "left-full -translate-x-1/2 -translate-y-1/2",
  right: "right-full translate-x-1/2 -translate-y-1/2",
}

/** Where the bubble enters from — a short slide away from the trigger. */
const ENTER_FROM: Record<TooltipSide, string> = {
  top: "translateY(4px) scale(0.96)",
  bottom: "translateY(-4px) scale(0.96)",
  left: "translateX(4px) scale(0.96)",
  right: "translateX(-4px) scale(0.96)",
}

export interface TooltipBubbleProps {
  /** Optional bold first line; `content` then reads as its detail. */
  heading?: React.ReactNode
  content: React.ReactNode
  /** Keyboard shortcut chips, e.g. "Ctrl K" or ["⌘", "K"]. */
  shortcut?: string | string[]
  side?: TooltipSide
  /** Arrow centre along the edge facing the trigger, in px; centred if omitted. */
  arrow?: number
  className?: string
}

/**
 * The tooltip's surface, without any behaviour: an ink bubble with an arrow,
 * an optional heading and shortcut chips. `Tooltip` positions it; it is also
 * usable on its own (docs, static previews).
 */
export function TooltipBubble({
  heading,
  content,
  shortcut,
  side = "top",
  arrow,
  className,
}: TooltipBubbleProps): React.ReactElement {
  const keys = shortcutKeys(shortcut)
  const vertical = side === "top" || side === "bottom"
  const arrowStyle: React.CSSProperties =
    arrow === undefined
      ? vertical
        ? { left: "50%" }
        : { top: "50%" }
      : vertical
        ? { left: arrow }
        : { top: arrow }
  return (
    <span
      className={cn(
        "relative block w-max max-w-[280px] rounded-[12px] bg-night px-3 py-2 text-left text-[12.5px] font-medium leading-snug text-night-ink shadow-pop ring-1 ring-inset ring-white/10",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("absolute h-2.5 w-2.5 rotate-45 rounded-[2px] bg-night", ARROW_CLASS[side])}
        style={arrowStyle}
      />
      <span className="relative flex items-start gap-3">
        <span className="min-w-0 break-words">
          {heading === undefined ? null : (
            <span className="block font-semibold text-night-ink">{heading}</span>
          )}
          <span className={cn("block", heading !== undefined && "mt-0.5 text-night-ink-muted")}>
            {content}
          </span>
        </span>
        {keys.length > 0 ? (
          <span className="-mr-1 flex shrink-0 items-center gap-1" aria-label={keys.join(" ")}>
            {keys.map((key, index) => (
              <kbd
                key={`${key}-${index}`}
                className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-[6px] bg-white/10 px-1.5 font-sans text-[11px] font-semibold text-night-ink-muted shadow-[inset_0_-1px_0_rgb(255_255_255/0.08)]"
              >
                {key}
              </kbd>
            ))}
          </span>
        ) : null}
      </span>
    </span>
  )
}

export interface TooltipProps extends Omit<TooltipBubbleProps, "arrow" | "className"> {
  /**
   * One focusable element (a button or link). It receives the hover/focus
   * handlers, a ref and `aria-describedby`; its native `title` is dropped so
   * the browser's own tooltip never doubles up. Disabled buttons fire no
   * pointer events — wrap them in a `<span>` first.
   */
  children: React.ReactElement
  /** Hover delay in ms. Focus from the keyboard opens immediately. */
  delay?: number
  /** Gap between trigger and bubble, in px. */
  offset?: number
  disabled?: boolean
  className?: string
}

/**
 * Moving between triggers within this window skips the delay, so scanning a
 * toolbar shows each tooltip at once instead of waiting on every button.
 */
const WARM_WINDOW_MS = 400
let lastHiddenAt = 0

type PopoverElement = HTMLElement & { showPopover?: () => void; hidePopover?: () => void }

type TriggerProps = {
  ref?: React.Ref<HTMLElement>
  title?: string
  "aria-describedby"?: string
  onPointerEnter?: (event: React.PointerEvent<HTMLElement>) => void
  onPointerLeave?: (event: React.PointerEvent<HTMLElement>) => void
  onPointerDown?: (event: React.PointerEvent<HTMLElement>) => void
  onFocus?: (event: React.FocusEvent<HTMLElement>) => void
  onBlur?: (event: React.FocusEvent<HTMLElement>) => void
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (typeof ref === "function") {
    ref(value)
  } else if (ref !== null && ref !== undefined) {
    ;(ref as React.RefObject<T | null>).current = value
  }
}

/**
 * Hover/focus tooltip in the Ink & Volt style: an ink bubble with an arrow
 * that flips to whichever side has room and never clips (it lives in the
 * browser's top layer via the popover API, like menus). Opens after `delay`
 * on hover and at once on keyboard focus; Escape, blur, pointer leave or a
 * press closes it. Touch never opens it — tooltips must stay supplementary,
 * so anything essential belongs in the trigger's own label.
 */
export function Tooltip({
  children,
  content,
  heading,
  shortcut,
  side = "top",
  delay = 350,
  offset = 8,
  disabled = false,
  className,
}: TooltipProps): React.ReactElement {
  const id = React.useId()
  const [open, setOpen] = React.useState(false)
  const [placement, setPlacement] = React.useState<TooltipPlacement | null>(null)
  const triggerRef = React.useRef<HTMLElement | null>(null)
  const bubbleRef = React.useRef<HTMLDivElement | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const empty = content === null || content === undefined || content === ""

  const show = React.useCallback(
    (immediate: boolean) => {
      clearTimeout(timer.current)
      if (disabled || empty) {
        return
      }
      const warm = Date.now() - lastHiddenAt < WARM_WINDOW_MS
      timer.current = setTimeout(() => setOpen(true), immediate || warm ? 0 : delay)
    },
    [delay, disabled, empty],
  )

  const hide = React.useCallback(() => {
    clearTimeout(timer.current)
    setOpen((current) => {
      if (current) {
        lastHiddenAt = Date.now()
      }
      return false
    })
  }, [])

  React.useEffect(() => () => clearTimeout(timer.current), [])

  React.useEffect(() => {
    if (disabled) {
      hide()
    }
  }, [disabled, hide])

  React.useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        hide()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open, hide])

  React.useLayoutEffect(() => {
    const bubble = bubbleRef.current as PopoverElement | null
    const trigger = triggerRef.current
    if (!open || bubble === null || trigger === null) {
      return
    }
    try {
      bubble.showPopover?.()
    } catch {
      // Already showing, or no popover API (then it is simply a fixed element).
    }
    const place = (): void => {
      const next = placeTooltip(
        trigger.getBoundingClientRect(),
        { width: bubble.offsetWidth, height: bubble.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        side,
        offset,
      )
      bubble.style.top = `${next.top}px`
      bubble.style.left = `${next.left}px`
      setPlacement(next)
    }
    place()
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
    return () => {
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
      try {
        bubble.hidePopover?.()
      } catch {
        // Already hidden.
      }
    }
  }, [open, side, offset])

  const child = children as React.ReactElement<TriggerProps>
  const childProps = child.props
  const describedBy = [childProps["aria-describedby"], empty ? undefined : id]
    .filter(Boolean)
    .join(" ")

  const trigger = React.cloneElement(child, {
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node
      assignRef(childProps.ref, node)
    },
    title: undefined,
    "aria-describedby": describedBy === "" ? undefined : describedBy,
    onPointerEnter: (event: React.PointerEvent<HTMLElement>) => {
      childProps.onPointerEnter?.(event)
      if (event.pointerType !== "touch") {
        show(false)
      }
    },
    onPointerLeave: (event: React.PointerEvent<HTMLElement>) => {
      childProps.onPointerLeave?.(event)
      hide()
    },
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      childProps.onPointerDown?.(event)
      hide()
    },
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(event)
      // Keyboard focus only; a mouse click focuses too but already hovered.
      if (event.currentTarget.matches(":focus-visible")) {
        show(true)
      }
    },
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(event)
      hide()
    },
  })

  const shownSide = placement?.side ?? side
  return (
    <>
      {trigger}
      {empty ? null : (
        <div
          ref={bubbleRef}
          id={id}
          role="tooltip"
          // Rendered while closed too, so `aria-describedby` always resolves.
          popover="manual"
          data-side={open ? shownSide : undefined}
          className="pointer-events-none fixed m-0 overflow-visible border-0 bg-transparent p-0 motion-safe:animate-tooltip-in"
          style={{ ["--tooltip-from" as string]: ENTER_FROM[shownSide] }}
        >
          <TooltipBubble
            heading={heading}
            content={content}
            shortcut={shortcut}
            side={shownSide}
            arrow={placement?.arrow}
            className={className}
          />
        </div>
      )}
    </>
  )
}
