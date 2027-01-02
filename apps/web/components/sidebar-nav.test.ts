import { describe, expect, test } from "bun:test"
import {
  formatNavCount,
  isActiveRoute,
  navFor,
  navItemAriaLabel,
  navItemsFor,
  sectionHasActive,
} from "./sidebar-nav"
import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import type { ChannelState, Channels } from "../lib/channels"
import { ALL_ROUTES, CORE_NAV, NAV_GROUPS, NAV_SECTIONS } from "./nav-sections"

const WORKING: ChannelState = {
  available: true,
  status: "ready",
  reason: null,
  simulated: false,
  connectable: true,
}
const MISSING: ChannelState = {
  available: false,
  status: "not_offered",
  reason: "Not available yet.",
  simulated: false,
  connectable: false,
}
const ALL_WORKING: Channels = { email: WORKING, calling: WORKING, whatsapp: WORKING }

describe("sidebar/isActiveRoute", () => {
  test("an exact match is current", () => {
    expect(isActiveRoute("/app/deals", "/app/deals")).toBe(true)
    expect(isActiveRoute("/app/deals", "/app/people")).toBe(false)
  })

  test("a nested route lights its parent", () => {
    expect(isActiveRoute("/app/settings/notifications", "/app/settings")).toBe(true)
  })

  test("a nested route that is itself an entry does not also light its parent", () => {
    // Both "/app/settings" and "/app/settings/onboarding" are nav entries.
    // Lighting both would show the user two current items at once.
    expect(isActiveRoute("/app/settings/onboarding", "/app/settings")).toBe(false)
    expect(isActiveRoute("/app/settings/onboarding", "/app/settings/onboarding")).toBe(true)
  })

  test("dashboard only ever matches exactly", () => {
    expect(isActiveRoute("/app/dashboard/anything", "/app/dashboard")).toBe(false)
    expect(isActiveRoute("/app/dashboard", "/app/dashboard")).toBe(true)
  })

  test("a partial path segment is not a prefix match", () => {
    // "/app/deals-archive" must not light "/app/deals".
    expect(isActiveRoute("/app/deals-archive", "/app/deals")).toBe(false)
  })
})

describe("nav-sections", () => {
  test("the always-visible core stays short and groups stay scannable", () => {
    // The sidebar fits a laptop screen only while these hold. A group that
    // grows past seven wants splitting, not a scrollbar.
    expect(CORE_NAV.length).toBeLessThanOrEqual(8)
    for (const group of NAV_GROUPS) {
      expect(group.items.length).toBeLessThanOrEqual(7)
      expect(group.items.length).toBeGreaterThan(0)
    }
  })

  test("every concrete page under app/app is reachable from navigation or the palette", () => {
    const root = join(import.meta.dir, "..", "app", "app")
    const routes = new Set(ALL_ROUTES.map((r) => r.href))
    // Top-level module folders with their own page.tsx (dynamic and private
    // folders are not destinations).
    const modules = readdirSync(root).filter(
      (name) =>
        !name.startsWith("[") &&
        !name.startsWith("_") &&
        statSync(join(root, name)).isDirectory() &&
        readdirSync(join(root, name)).includes("page.tsx"),
    )
    const unreachable = modules.filter((name) => !routes.has(`/app/${name}`))
    expect(unreachable).toEqual([])
  })

  test("section ids are unique and every route appears exactly once", () => {
    const ids = NAV_SECTIONS.map((section) => section.id)
    expect(new Set(ids).size).toBe(ids.length)
    const hrefs = ALL_ROUTES.map((route) => route.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
  })
})

describe("sidebar/sectionHasActive", () => {
  test("reports only the group holding the current route", () => {
    const inGroup = NAV_SECTIONS.filter((section) => sectionHasActive("/app/leads/abc", section))
    expect(inGroup.map((section) => section.id)).toEqual(["sales"])
    const inCore = NAV_SECTIONS.filter((section) => sectionHasActive("/app/deals", section))
    expect(inCore.map((section) => section.id)).toEqual(["core"])
  })

  test("an unknown route lights no section", () => {
    for (const section of NAV_SECTIONS) {
      expect(sectionHasActive("/app/nowhere", section)).toBe(false)
    }
  })
})

describe("sidebar/formatNavCount", () => {
  test("renders no badge for absent, zero or nonsense counts", () => {
    expect(formatNavCount(undefined)).toBeUndefined()
    expect(formatNavCount(0)).toBeUndefined()
    expect(formatNavCount(-3)).toBeUndefined()
    expect(formatNavCount(Number.NaN)).toBeUndefined()
  })

  test("abbreviates past three digits so the label keeps its room", () => {
    expect(formatNavCount(7)).toBe("7")
    expect(formatNavCount(999)).toBe("999")
    expect(formatNavCount(1000)).toBe("1k")
    expect(formatNavCount(1200)).toBe("1.2k")
    expect(formatNavCount(12_000)).toBe("9k+")
  })
})

describe("sidebar/navItemAriaLabel", () => {
  test("folds the count into the label so a badge is not colour-only", () => {
    expect(navItemAriaLabel({ href: "/app/inbox", label: "Inbox", count: 12 })).toBe("Inbox, 12")
    expect(navItemAriaLabel({ href: "/app/inbox", label: "Inbox" })).toBe("Inbox")
  })

  test("folds the group in too, for the rail where headings are not rendered", () => {
    // Collapsed, "Search" alone does not say which part of the product it
    // belongs to, because the visible heading is gone.
    expect(navItemAriaLabel({ href: "/app/search", label: "Search" }, "Insights")).toBe(
      "Search, Insights",
    )
    expect(navItemAriaLabel({ href: "/app/inbox", label: "Inbox", count: 3 }, "Inbox")).toBe(
      "Inbox, Inbox, 3",
    )
  })
})

describe("sidebar/navFor", () => {
  const hrefs = (role: string) =>
    navFor(NAV_SECTIONS, { role, channels: ALL_WORKING }).flatMap((section) =>
      section.items.map((item) => item.href),
    )

  test("owners and admins see every entry, including workspace configuration", () => {
    const all = ALL_ROUTES.filter((route) => NAV_SECTIONS.some((s) => s.items.includes(route)))
    expect(hrefs("owner")).toEqual(all.map((route) => route.href))
    expect(hrefs("admin")).toEqual(all.map((route) => route.href))
  })

  test("members and viewers do not see admin-only configuration pages", () => {
    for (const role of ["member", "viewer"]) {
      const visible = hrefs(role)
      for (const adminOnly of [
        "/app/settings",
        "/app/integrations",
        "/app/import-export",
        "/app/api-webhooks",
        "/app/marketplace",
        "/app/settings/onboarding",
      ]) {
        expect(visible).not.toContain(adminOnly)
      }
      // Day-to-day work stays reachable.
      expect(visible).toContain("/app/people")
      expect(visible).toContain("/app/deals")
      expect(visible).toContain("/app/custom-objects")
    }
  })

  test("an unknown role is treated as a viewer, and empty sections are dropped", () => {
    expect(hrefs("intruder")).toEqual(hrefs("viewer"))
    const sections = navFor(
      [{ id: "x", label: "X", items: [{ href: "/a", label: "A", requires: "admin" }] }],
      { role: "member", channels: ALL_WORKING },
    )
    expect(sections).toEqual([])
  })

  test("palette-only routes are filtered the same way", () => {
    const count = (role: string) => navItemsFor(ALL_ROUTES, { role, channels: ALL_WORKING }).length
    expect(count("member")).toBeLessThan(ALL_ROUTES.length)
    expect(count("owner")).toBe(ALL_ROUTES.length)
  })
})

describe("sidebar/channels without a provider", () => {
  const owner = (channels: Channels | undefined) =>
    navItemsFor(ALL_ROUTES, { role: "owner", channels })
  const hrefs = (channels: Channels | undefined) => owner(channels).map((item) => item.href)

  test("calling and WhatsApp leave the navigation and the palette; email stays", () => {
    const visible = hrefs({ email: MISSING, calling: MISSING, whatsapp: MISSING })
    expect(visible).not.toContain("/app/calling")
    expect(visible).not.toContain("/app/whatsapp")
    // Email has its history and is where a mailbox gets connected from.
    expect(visible).toContain("/app/email")
    expect(visible.length).toBe(ALL_ROUTES.length - 2)
  })

  test("nothing is offered before the API has answered", () => {
    expect(hrefs(undefined)).not.toContain("/app/calling")
    expect(hrefs(undefined)).not.toContain("/app/whatsapp")
  })

  test("each channel is decided on its own", () => {
    const visible = hrefs({ email: MISSING, calling: MISSING, whatsapp: WORKING })
    expect(visible).toContain("/app/whatsapp")
    expect(visible).not.toContain("/app/calling")
  })

  test("a simulated channel stays and says so; a real one keeps its plain name", () => {
    const simulated = { ...MISSING, status: "not_connected", simulated: true } as const
    const labels = owner({ ...ALL_WORKING, calling: simulated }).map((item) => item.label)
    expect(labels).toContain("Calling (simulated)")
    expect(labels).toContain("WhatsApp")
  })
})
