import type { PermissionAction } from "@unsealed-crm/permissions"
import type { ChannelId } from "@/lib/channels"

export type NavItem = {
  href: string
  label: string
  count?: number
  /**
   * Workspace permission needed for the page to be useful. Entries the
   * caller's role cannot use are left out of the sidebar, mobile menu and
   * command palette (`navForRole` in sidebar-nav.ts). Ergonomics only — the
   * page and the API still enforce it. Omitted = every member can use it.
   */
  requires?: PermissionAction
  /**
   * The page is about a channel that may not work here. Without a real
   * provider the entry is left out (`navItemsFor` in sidebar-nav.ts); a
   * development server keeps it, marked as simulated.
   */
  channel?: ChannelId
}

export type NavSection = { id: string; label: string; items: NavItem[] }

/**
 * Navigation information architecture (docs/design/DASHBOARD-REDESIGN.md §2).
 *
 * Five earlier sidebar redesigns all failed the same way: they re-skinned
 * one flat list of ~30 equal-weight links. The list was the problem, so it
 * is now split by how often you need it:
 *
 *   - CORE_NAV — the seven places a salesperson lives in, always visible.
 *   - NAV_GROUPS — everything else, in collapsible groups of at most seven,
 *     closed by default and opened on demand (or automatically when they
 *     hold the current page).
 *   - PALETTE_ONLY_ROUTES — pages reachable from ⌘K but not worth a row
 *     (search IS the palette; the assistant has its own card).
 *
 * Every concrete page under `app/app` is reachable from one of these, while
 * it has something to offer: WhatsApp and Calling leave when no provider can
 * deliver (`NavItem.channel`).
 */

export const CORE_NAV: NavItem[] = [
  { href: "/app/dashboard", label: "Dashboard" },
  { href: "/app/inbox", label: "Inbox" },
  { href: "/app/people", label: "People" },
  { href: "/app/companies", label: "Companies" },
  { href: "/app/deals", label: "Deals" },
  { href: "/app/tasks", label: "Tasks" },
  { href: "/app/calendar", label: "Calendar" },
]

export const NAV_GROUPS: NavSection[] = [
  {
    id: "sales",
    label: "Sales",
    items: [
      { href: "/app/leads", label: "Leads" },
      { href: "/app/pipelines", label: "Pipelines" },
      { href: "/app/products", label: "Products" },
      { href: "/app/quotes", label: "Quotes" },
      { href: "/app/invoices", label: "Invoices" },
    ],
  },
  {
    id: "engage",
    label: "Engage",
    items: [
      { href: "/app/email", label: "Email" },
      { href: "/app/whatsapp", label: "WhatsApp", channel: "whatsapp" },
      { href: "/app/calling", label: "Calling", channel: "calling" },
      { href: "/app/sequences", label: "Sequences" },
      { href: "/app/marketing", label: "Marketing" },
      { href: "/app/booking-links", label: "Booking links" },
    ],
  },
  {
    id: "service",
    label: "Service",
    items: [
      { href: "/app/tickets", label: "Tickets" },
      { href: "/app/knowledge-base", label: "Knowledge base" },
      { href: "/app/customer-success", label: "Customer success" },
    ],
  },
  {
    id: "insights",
    label: "Insights",
    items: [
      { href: "/app/activities", label: "Activities" },
      { href: "/app/reports", label: "Reports" },
      { href: "/app/dashboards", label: "Dashboards" },
      { href: "/app/files", label: "Files" },
    ],
  },
  {
    id: "automate",
    label: "Automate & AI",
    items: [
      { href: "/app/automation", label: "Automation" },
      { href: "/app/forms", label: "Forms" },
      { href: "/app/ai/agents", label: "AI agents" },
      { href: "/app/conversation-intelligence", label: "Call insights" },
      { href: "/app/ai/governance", label: "AI governance" },
    ],
  },
  {
    id: "admin",
    label: "Settings",
    items: [
      // Workspace configuration: owners and admins only (spec 40/41 §8).
      { href: "/app/settings", label: "General", requires: "admin" },
      { href: "/app/integrations", label: "Integrations", requires: "admin" },
      { href: "/app/import-export", label: "Import / Export", requires: "admin" },
      // Everyone works with custom-object RECORDS; only the schema is admin.
      { href: "/app/custom-objects", label: "Custom objects" },
      { href: "/app/api-webhooks", label: "API & webhooks", requires: "admin" },
      { href: "/app/marketplace", label: "Marketplace", requires: "admin" },
      { href: "/app/settings/onboarding", label: "Onboarding", requires: "admin" },
    ],
  },
]

/** Reachable from the command palette only. */
export const PALETTE_ONLY_ROUTES: NavItem[] = [
  { href: "/app/ai", label: "Wax" },
  { href: "/app/search", label: "Search" },
  { href: "/app/notifications", label: "Notifications" },
]

/** Core as a section, then the groups — for lists that render everything (mobile "More"). */
export const NAV_SECTIONS: NavSection[] = [
  { id: "core", label: "Workspace", items: CORE_NAV },
  ...NAV_GROUPS,
]

/** Every route, for the command palette and active-route matching. Must stay exhaustive. */
export const ALL_ROUTES: NavItem[] = [
  ...NAV_SECTIONS.flatMap((s) => s.items),
  ...PALETTE_ONLY_ROUTES,
]
