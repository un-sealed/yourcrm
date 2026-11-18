import { describe, expect, test } from "bun:test"
import * as React from "react"
import { Tooltip, TooltipBubble, placeTooltip, shortcutKeys } from "./tooltip"
import { findAll, html, only, expand, textOf } from "./test-helpers"

const VIEWPORT = { width: 1000, height: 800 }
const SIZE = { width: 120, height: 40 }
const anchor = (left: number, top: number, width = 40, height = 32) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

describe("ui/tooltip/placeTooltip", () => {
  test("centres on the preferred side when it fits", () => {
    expect(placeTooltip(anchor(480, 400), SIZE, VIEWPORT, "top", 8)).toEqual({
      side: "top",
      top: 352,
      left: 440,
      arrow: 60,
    })
  })

  test("flips to the opposite side when the preferred one has no room", () => {
    const placed = placeTooltip(anchor(480, 10), SIZE, VIEWPORT, "top", 8)
    expect(placed.side).toBe("bottom")
    expect(placed.top).toBe(50)
  })

  test("falls back to the cross axis when neither vertical side fits", () => {
    const tall = { width: 120, height: 500 }
    expect(placeTooltip(anchor(100, 300, 40, 200), tall, VIEWPORT, "top", 8).side).toBe("right")
  })

  test("clamps into the viewport and keeps the arrow on the trigger", () => {
    const placed = placeTooltip(anchor(2, 400, 20), SIZE, VIEWPORT, "bottom", 8)
    expect(placed.left).toBe(8)
    // Trigger centre is x=12 → 4px into the bubble, clamped clear of the corner.
    expect(placed.arrow).toBe(12)
  })

  test("side placements centre vertically", () => {
    const placed = placeTooltip(anchor(400, 400), SIZE, VIEWPORT, "right", 8)
    expect(placed).toEqual({ side: "right", top: 396, left: 448, arrow: 20 })
  })
})

describe("ui/tooltip/shortcutKeys", () => {
  test("splits strings on whitespace and keeps arrays", () => {
    expect(shortcutKeys("Ctrl  K")).toEqual(["Ctrl", "K"])
    expect(shortcutKeys(["⌘", "K"])).toEqual(["⌘", "K"])
    expect(shortcutKeys(undefined)).toEqual([])
  })
})

describe("ui/TooltipBubble", () => {
  test("renders content, an optional heading and shortcut chips", () => {
    const markup = html(
      <TooltipBubble heading="Brightline" content="15:00 – 16:00" shortcut="G C" />,
    )
    expect(markup).toContain("Brightline")
    expect(markup).toContain("15:00 – 16:00")
    expect(
      findAll(
        expand(<TooltipBubble content="Search" shortcut="Ctrl K" />),
        (n) => n.type === "kbd",
      ),
    ).toHaveLength(2)
  })

  test("the arrow sits on the edge facing the trigger", () => {
    const arrowOf = (side: "top" | "bottom" | "left" | "right") =>
      findAll(expand(<TooltipBubble content="x" side={side} />), (n) =>
        String(n.props["className"] ?? "").includes("rotate-45"),
      )[0]
    expect(String(arrowOf("top")?.props["className"])).toContain("top-full")
    expect(String(arrowOf("bottom")?.props["className"])).toContain("bottom-full")
    expect(String(arrowOf("left")?.props["className"])).toContain("left-full")
    expect(String(arrowOf("right")?.props["className"])).toContain("right-full")
  })

  test("plain content has no heading line", () => {
    const node = only(expand(<TooltipBubble content="Collapse sidebar" />))
    expect(textOf(node)).toBe("Collapse sidebar")
    expect(html(<TooltipBubble content="x" />)).not.toContain('font-semibold text-night-ink"')
  })
})

describe("ui/Tooltip", () => {
  test("wraps a single trigger element", () => {
    const element = (
      <Tooltip content="Move left" side="bottom" shortcut="Alt ←" delay={0}>
        <button type="button">←</button>
      </Tooltip>
    )
    expect(React.isValidElement(element)).toBe(true)
    expect(element.props.side).toBe("bottom")
  })
})
