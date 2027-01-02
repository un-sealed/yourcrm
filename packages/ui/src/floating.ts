import * as React from "react"

export type FloatingAlign = "start" | "end"

export interface AnchoredPopoverOptions {
  open: boolean
  anchorRef: React.RefObject<HTMLElement | null>
  popoverRef: React.RefObject<HTMLElement | null>
  align?: FloatingAlign
  /** Gap between anchor and popover, in px. */
  offset?: number
  /** Popover is at least as wide as the anchor. */
  matchWidth?: boolean
}

const VIEWPORT_MARGIN = 8

/** Which side of the anchor the popover sits on; pure so it can be tested. */
export function choosePlacement(
  anchor: { top: number; bottom: number },
  popoverHeight: number,
  viewportHeight: number,
  offset: number,
): "bottom" | "top" {
  const below = viewportHeight - anchor.bottom - offset - VIEWPORT_MARGIN
  const above = anchor.top - offset - VIEWPORT_MARGIN
  return popoverHeight <= below || below >= above ? "bottom" : "top"
}

/** Horizontal position clamped into the viewport; pure so it can be tested. */
export function clampLeft(
  anchor: { left: number; right: number },
  popoverWidth: number,
  viewportWidth: number,
  align: FloatingAlign,
): number {
  const preferred = align === "end" ? anchor.right - popoverWidth : anchor.left
  const max = viewportWidth - popoverWidth - VIEWPORT_MARGIN
  return Math.max(VIEWPORT_MARGIN, Math.min(preferred, max))
}

type PopoverElement = HTMLElement & { showPopover?: () => void; hidePopover?: () => void }

/**
 * Anchors a `popover="manual"` element to a trigger. The popover API puts
 * the panel in the browser's top layer, so it is never clipped by an
 * `overflow-hidden` card or a scroll container and always sits above dialogs,
 * without a portal. Position is recomputed on scroll and resize; the panel
 * flips above the trigger when there is no room below.
 */
export function useAnchoredPopover({
  open,
  anchorRef,
  popoverRef,
  align = "start",
  offset = 6,
  matchWidth = false,
}: AnchoredPopoverOptions): "bottom" | "top" {
  const [placement, setPlacement] = React.useState<"bottom" | "top">("bottom")

  React.useLayoutEffect(() => {
    const popover = popoverRef.current as PopoverElement | null
    const anchor = anchorRef.current
    if (!open || popover === null || anchor === null) {
      return
    }
    try {
      popover.showPopover?.()
    } catch {
      // Already showing, or the popover API is unavailable (then the panel
      // simply renders as a fixed element, which still works).
    }

    const place = (): void => {
      const rect = anchor.getBoundingClientRect()
      if (matchWidth) {
        popover.style.minWidth = `${rect.width}px`
      }
      const width = popover.offsetWidth
      const height = popover.offsetHeight
      const side = choosePlacement(rect, height, window.innerHeight, offset)
      const top =
        side === "bottom"
          ? Math.min(rect.bottom + offset, window.innerHeight - height - VIEWPORT_MARGIN)
          : Math.max(VIEWPORT_MARGIN, rect.top - offset - height)
      popover.style.top = `${Math.max(VIEWPORT_MARGIN, top)}px`
      popover.style.left = `${clampLeft(rect, width, window.innerWidth, align)}px`
      setPlacement(side)
    }

    place()
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
    return () => {
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
      try {
        popover.hidePopover?.()
      } catch {
        // Already hidden.
      }
    }
  }, [open, anchorRef, popoverRef, align, offset, matchWidth])

  return placement
}

/**
 * Closes a popup on a pointer press outside every given element. Presses on
 * the trigger are excluded so the trigger's own click can toggle.
 */
export function useDismiss(
  open: boolean,
  refs: Array<React.RefObject<HTMLElement | null>>,
  onDismiss: () => void,
): void {
  const latest = React.useRef({ refs, onDismiss })
  latest.current = { refs, onDismiss }
  React.useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node
      const { refs: current, onDismiss: dismiss } = latest.current
      if (current.every((ref) => ref.current === null || !ref.current.contains(target))) {
        dismiss()
      }
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => document.removeEventListener("pointerdown", onPointerDown, true)
  }, [open])
}

/** Shared surface of every floating panel (menu, select list, combobox list). */
export const floatingPanelClass =
  "fixed m-0 overflow-auto rounded-[20px] border border-border bg-surface-1 p-1.5 text-ink-primary shadow-pop outline-none motion-safe:animate-pop-in"

/** Type-ahead: the next label after `from` starting with `query` (wraps). */
export function typeaheadIndex(labels: string[], query: string, from: number): number {
  const q = query.toLowerCase()
  if (q === "" || labels.length === 0) {
    return -1
  }
  for (let step = 1; step <= labels.length; step++) {
    const index = (from + step) % labels.length
    if ((labels[index] ?? "").toLowerCase().startsWith(q)) {
      return index
    }
  }
  return -1
}
