"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Menu, MenuItem, MenuLabel, Tooltip, cn } from "@unsealed-crm/ui"
import { ALL_ROUTES } from "./nav-sections"
import { navItemsFor } from "./sidebar-nav"
import { NotificationBell } from "./notification-bell"
import { ConfirmEmailBanner } from "./confirm-email-banner"
import { OfflineBanner } from "./offline-banner"
import { MobileNav } from "./mobile-nav"
import { NavIcon } from "./nav-icons"
import { BrandMark } from "./brand-mark"
import { PanelIcon, Sidebar } from "./sidebar"
import { ThemeToggle } from "./theme-toggle"
import { useWorkspaceProfile } from "./use-nav-data"
import { UserMenu } from "./user-menu"
import { useUiStore } from "@/lib/store"
import { useChannels } from "@/lib/use-channels"
import { useWorkspaceAccess } from "@/lib/use-me"

/**
 * App shell — "Ink & Volt" (docs/design/DASHBOARD-REDESIGN.md §2).
 *
 * Two columns on the grey canvas: the floating ink sidebar, and a content
 * column whose cards sit directly on the canvas (no wrapping panel). The
 * topbar is not a bar either — it is a row of floating white controls: a
 * search pill on the left, then Create, theme, notifications and the
 * account chip as discrete circles/pills on the right.
 *
 * Layout contract: the shell is exactly one viewport tall (`h-dvh`) and
 * never scrolls as a document; the sidebar and <main> each own their
 * scrollbar (<main> keeps its gutter reserved, so short and long pages are
 * the same width and switching pages never shifts). A page that should fill the viewport (the AI chat column,
 * inbox panes) renders a root of `h-full` and scrolls internally.
 */

const CREATE_LINKS = [
  { href: "/app/people/new", icon: "/app/people", label: "Person", hint: "Add a contact" },
  { href: "/app/companies/new", icon: "/app/companies", label: "Company", hint: "Add an account" },
  {
    href: "/app/activities/new",
    icon: "/app/activities",
    label: "Activity",
    hint: "Log a call, meeting or note",
  },
  { href: "/app/quotes/new", icon: "/app/quotes", label: "Quote", hint: "Price up a deal" },
  { href: "/app/invoices/new", icon: "/app/invoices", label: "Invoice", hint: "Bill a customer" },
  { href: "/app/tickets/new", icon: "/app/tickets", label: "Ticket", hint: "Open a support case" },
  { href: "/app/reports/new", icon: "/app/reports", label: "Report", hint: "Chart your data" },
]

export function AppShell({ children }: { children: React.ReactNode }) {
  const { sidebarOpen, toggleSidebar } = useUiStore()
  const label = useWorkspaceProfile().data?.name ?? "Unsealed CRM"
  const [paletteOpen, setPaletteOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setPaletteOpen(true)
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  return (
    <div className="relative flex h-dvh gap-3 overflow-hidden bg-page p-2 md:p-3">
      <Sidebar
        expanded={sidebarOpen}
        onExpand={() => {
          if (!sidebarOpen) toggleSidebar()
        }}
        onSearch={() => setPaletteOpen(true)}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <OfflineBanner />
        <ConfirmEmailBanner />
        <header className="z-30 flex h-[60px] shrink-0 items-center gap-2 px-1 md:h-[68px] md:px-3">
          <Link
            href="/app/dashboard"
            aria-label={`${label} home`}
            className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong md:hidden"
          >
            <BrandMark className="h-10 w-10" />
          </Link>
          <Tooltip content={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"} side="bottom">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
              aria-expanded={sidebarOpen}
              className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-1 text-ink-primary shadow-card transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong md:flex"
            >
              <PanelIcon className="h-[18px] w-[18px]" />
            </button>
          </Tooltip>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-11 w-full min-w-0 max-w-[420px] items-center gap-2.5 rounded-pill bg-surface-1 px-4 text-sm text-ink-muted shadow-card transition-colors hover:text-ink-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              className="h-[18px] w-[18px] shrink-0 text-ink-secondary"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.3-4.3" />
            </svg>
            <span className="truncate">Search or jump to…</span>
            <kbd className="ml-auto hidden rounded-md bg-surface-2 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-ink-secondary sm:inline">
              ⌘K
            </kbd>
          </button>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <CreateMenu />
            <ThemeToggle className="hidden sm:flex" />
            <NotificationBell />
            <UserMenu />
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto px-1 pb-24 pt-1 [scrollbar-gutter:stable] md:pb-8 md:pl-3 md:pr-0">
          {children}
        </main>
      </div>

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
      <MobileNav />
    </div>
  )
}

function CreateMenu() {
  return (
    <Menu
      label="Create"
      align="end"
      className="w-72"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label="Create"
          className={cn(
            "flex h-11 items-center gap-2 rounded-pill bg-brand px-3 text-sm font-semibold text-surface-1 transition-colors hover:bg-brand-hover sm:px-4",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page",
          )}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            strokeLinecap="round"
            className={cn(
              "h-4 w-4 transition-transform duration-200",
              props["data-open"] && "rotate-45",
            )}
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span className="hidden sm:inline">Create</span>
        </button>
      )}
    >
      <MenuLabel>Create new</MenuLabel>
      {CREATE_LINKS.map((link) => (
        <MenuItem
          key={link.href}
          as={Link}
          href={link.href}
          icon={<NavIcon href={link.icon} />}
          description={link.hint}
        >
          {link.label}
        </MenuItem>
      ))}
    </Menu>
  )
}

/** Global search / command palette (route navigation). */
function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const { role } = useWorkspaceAccess()
  const { data: channels } = useChannels()
  const matches = navItemsFor(ALL_ROUTES, { role, channels })
    .filter((r) => r.label.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 12)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-night/40 p-4 pt-24 backdrop-blur-[3px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-card bg-surface-1 shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches[0]) {
              router.push(matches[0].href)
              onClose()
            }
          }}
          placeholder="Search pages and jump…"
          className="w-full border-b border-border bg-transparent px-5 py-4 text-[15px] text-ink-primary outline-none placeholder:text-ink-muted"
        />
        <ul className="max-h-72 overflow-y-auto p-2">
          {matches.map((m) => (
            <li key={m.href}>
              <Link
                href={m.href}
                onClick={onClose}
                className="flex items-center gap-2.5 rounded-ctl px-3 py-2 text-sm text-ink-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
              >
                <NavIcon href={m.href} className="h-4 w-4 text-ink-muted" />
                {m.label}
              </Link>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-ink-muted">No matches</li>
          )}
        </ul>
        <p className="flex items-center gap-3 border-t border-border px-4 py-2 text-[11px] text-ink-muted">
          <span>↵ open</span>
          <span>esc close</span>
        </p>
      </div>
    </div>
  )
}
