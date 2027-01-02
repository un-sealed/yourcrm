"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Menu, MenuItem, Tooltip, cn } from "@unsealed-crm/ui"
import { useRecents, type RecentKind } from "@/lib/recents"
import { useChannels } from "@/lib/use-channels"
import { useWorkspaceAccess } from "@/lib/use-me"
import { useWax } from "@/lib/use-wax"
import { WAX } from "@/lib/wax"
import { CORE_NAV, NAV_GROUPS, type NavItem, type NavSection } from "./nav-sections"
import { NavIcon } from "./nav-icons"
import {
  formatNavCount,
  isActiveRoute,
  navFor,
  navItemAriaLabel,
  navItemsFor,
  sectionHasActive,
} from "./sidebar-nav"
import { useNavCounts, useTrackRecents, useWorkspaceProfile } from "./use-nav-data"
import { WaxIcon } from "./wax-icon"

/**
 * Primary navigation — "Ink & Volt" (docs/design/DASHBOARD-REDESIGN.md §2).
 *
 * An ink panel floating on the canvas, organised by how often you need
 * each place rather than as one flat list:
 *
 *   workspace switcher · search
 *   CORE — seven always-visible destinations, with live badges
 *   RECENT — the last records you opened
 *   GROUPS — everything else, collapsible, remembered, auto-opened when
 *            they hold the current page
 *   the "Ask Wax" card
 *
 * Selection is quiet: a lighter row with the icon inside a volt disc. Volt
 * as a large fill is reserved for the assistant card at the bottom.
 *
 * Collapsing (the panel control before the topbar search) narrows the panel
 * to an icon rail; a group icon on the rail re-expands the panel with that
 * group open.
 */

const PANEL_WIDTH = "w-[256px]"
const RAIL_WIDTH = "w-[72px]"
const GROUPS_STORAGE_KEY = "unsealed-crm.nav.groups.v1"
const RECENTS_SHOWN = 3

function Svg({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  )
}

export function PanelIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9.5 4v16" />
    </Svg>
  )
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </Svg>
  )
}

function ArrowIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Svg>
  )
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  )
}

function UpDownIcon({ className }: { className?: string }) {
  return (
    <Svg className={className}>
      <path d="m7 9 5-5 5 5M7 15l5 5 5-5" />
    </Svg>
  )
}

/**
 * The Unsealed CRM mark: an opened seal — a ring broken at the top right with
 * the volt dot breaking out of it. The ring follows `currentColor`, so it reads
 * on the light canvas, the dark nav and the night hero alike. Keep in sync with
 * public/icons/icon.svg and the fixed-colour files for use outside the app
 * (emails, docs, marketing) in public/brand/: `*-on-light.svg` has the ink
 * ring for light backgrounds, `*-on-dark.svg` the light ring for dark ones.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" className={cn("shrink-0", className)}>
      <path
        d="M80.83 46.76A31 31 0 1 1 53.24 19.17"
        fill="none"
        stroke="currentColor"
        strokeWidth="15"
        strokeLinecap="round"
      />
      <circle cx="76.16" cy="23.84" r="10" fill="var(--volt)" />
    </svg>
  )
}

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nav-brand focus-visible:ring-offset-2 focus-visible:ring-offset-nav"

const GROUP_ICON: Record<string, string> = {
  sales: "group:sales",
  engage: "group:engage",
  service: "group:service",
  insights: "group:insights",
  automate: "group:automate",
  admin: "/app/settings",
}

const KIND_LABEL: Record<RecentKind, string> = {
  person: "Person",
  company: "Company",
  deal: "Deal",
  lead: "Lead",
}

/* ------------------------------------------------------------------------ */

function WorkspaceSwitcher({ expanded }: { expanded: boolean }) {
  const profile = useWorkspaceProfile()
  // Settings and the setup checklist are owner/admin pages.
  const canConfigure = useWorkspaceAccess().can("admin")
  const name = profile.data?.name ?? "Unsealed CRM"

  if (!expanded) {
    return (
      <Tooltip content={name} side="right">
        <Link
          href="/app/dashboard"
          aria-label={`${name} home`}
          className={cn("mx-auto rounded-full", focusRing)}
        >
          <BrandMark className="h-10 w-10 text-nav-ink" />
        </Link>
      </Tooltip>
    )
  }

  return (
    <Menu
      label="Workspace"
      tone="night"
      matchWidth
      trigger={(props, open) => (
        <button
          type="button"
          {...props}
          className={cn(
            "flex w-full items-center gap-3 rounded-[18px] p-1.5 pr-2.5 text-left transition-colors hover:bg-nav-hover",
            open && "bg-nav-hover",
            focusRing,
          )}
        >
          <BrandMark className="h-10 w-10 text-nav-ink" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14.5px] font-semibold leading-tight text-nav-ink">
              {name}
            </span>
            <span className="block truncate text-[11.5px] leading-tight text-nav-ink-muted">
              {profile.data?.slug ? `Unsealed CRM · ${profile.data.slug}` : "Workspace"}
            </span>
          </span>
          <UpDownIcon className="h-4 w-4 shrink-0 text-nav-ink-muted" />
        </button>
      )}
    >
      <div className="mb-1.5 flex items-center gap-3 rounded-[16px] bg-white/[0.05] p-2.5">
        <BrandMark className="h-9 w-9 text-nav-ink" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-nav-ink">{name}</span>
          <span className="block truncate text-[11.5px] text-nav-ink-muted">Current workspace</span>
        </span>
        <span
          aria-hidden="true"
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-volt text-volt-ink"
        >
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
        </span>
      </div>
      {canConfigure ? (
        <MenuItem as={Link} href="/app/settings" icon={<NavIcon href="/app/settings" />}>
          Workspace settings
        </MenuItem>
      ) : null}
      {canConfigure ? (
        <MenuItem
          as={Link}
          href="/app/settings/onboarding"
          icon={<NavIcon href="/app/settings/onboarding" />}
        >
          Setup checklist
        </MenuItem>
      ) : null}
      <MenuItem
        as={Link}
        href="/app/settings/notifications"
        icon={<NavIcon href="/app/notifications" />}
      >
        Notifications
      </MenuItem>
    </Menu>
  )
}

/* ------------------------------------------------------------------------ */

function CoreRow({
  item,
  active,
  expanded,
}: {
  item: NavItem
  active: boolean
  expanded: boolean
}) {
  const badge = formatNavCount(item.count)
  return (
    <Tooltip
      content={badge === undefined ? item.label : `${item.label} · ${badge}`}
      side="right"
      disabled={expanded}
    >
      <Link
        href={item.href}
        // The whole page, not just its loading state (Next's default for pages rendered per
        // request): a click then shows it at once. Pages load their records in the browser, so
        // there is no data in it that could be out of date.
        prefetch
        aria-current={active ? "page" : undefined}
        aria-label={navItemAriaLabel(item)}
        className={cn(
          "group relative flex h-[38px] items-center gap-2.5 rounded-pill text-[13.5px] transition-colors",
          focusRing,
          expanded ? "pl-[3px] pr-2.5" : "mx-auto w-10 justify-center",
          active
            ? "bg-nav-selected font-semibold text-nav-ink"
            : "text-nav-ink-2 hover:bg-nav-hover hover:text-nav-ink",
        )}
      >
        <span
          className={cn(
            "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full transition-colors",
            active
              ? "bg-nav-active text-nav-active-ink"
              : "text-nav-ink-muted group-hover:text-nav-ink",
          )}
        >
          <NavIcon href={item.href} className="h-[18px] w-[18px]" />
        </span>
        {expanded ? (
          <>
            <span className="truncate">{item.label}</span>
            {badge !== undefined ? (
              <span
                aria-hidden="true"
                className="ml-auto shrink-0 rounded-pill bg-nav-selected px-2 py-0.5 text-[11px] font-semibold tabular-nums text-nav-ink"
              >
                {badge}
              </span>
            ) : null}
          </>
        ) : badge !== undefined ? (
          <span
            aria-hidden="true"
            className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-nav-brand ring-2 ring-nav"
          />
        ) : null}
      </Link>
    </Tooltip>
  )
}

function RecentList() {
  const all = useRecents((s) => s.items)
  const clear = useRecents((s) => s.clear)
  const pathname = usePathname()
  const items = all.slice(0, RECENTS_SHOWN)
  if (items.length === 0) return null

  return (
    <div className="mt-4">
      <div className="group/recent flex items-center justify-between px-2.5 pb-1">
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-nav-ink-muted">
          Recent
        </p>
        <button
          type="button"
          onClick={clear}
          className={cn(
            "rounded-pill px-1.5 text-[11px] text-nav-ink-muted opacity-0 transition-opacity hover:text-nav-ink focus-visible:opacity-100 group-hover/recent:opacity-100",
            focusRing,
          )}
        >
          Clear
        </button>
      </div>
      <ul className="flex flex-col gap-0.5">
        {items.map((r) => {
          const active = pathname === r.href
          return (
            <li key={`${r.kind}:${r.id}`}>
              <Link
                href={r.href}
                aria-current={active ? "page" : undefined}
                aria-label={`${r.name}, ${KIND_LABEL[r.kind]}`}
                className={cn(
                  "group flex h-[38px] items-center gap-2.5 rounded-pill pl-[3px] pr-2.5 text-[13px] transition-colors",
                  focusRing,
                  active
                    ? "bg-nav-selected text-nav-ink"
                    : "text-nav-ink-2 hover:bg-nav-hover hover:text-nav-ink",
                )}
              >
                <span
                  aria-hidden="true"
                  className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-nav-selected text-[11px] font-bold text-nav-ink"
                >
                  {r.name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <span aria-hidden="true" className="shrink-0 text-[11px] text-nav-ink-muted">
                  {KIND_LABEL[r.kind]}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Group({
  section,
  open,
  onToggle,
  pathname,
}: {
  section: NavSection
  open: boolean
  onToggle: () => void
  pathname: string
}) {
  const holdsActive = sectionHasActive(pathname, section)
  const listId = `nav-group-${section.id}`
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className={cn(
          "group flex h-[38px] w-full items-center gap-2.5 rounded-pill pl-[3px] pr-2.5 text-[13.5px] transition-colors hover:bg-nav-hover hover:text-nav-ink",
          focusRing,
          holdsActive && !open ? "text-nav-ink" : "text-nav-ink-2",
        )}
      >
        <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center text-nav-ink-muted group-hover:text-nav-ink">
          <NavIcon href={GROUP_ICON[section.id] ?? ""} className="h-[18px] w-[18px]" />
        </span>
        <span className="truncate">{section.label}</span>
        {holdsActive && !open ? (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-volt">
            <span className="sr-only">(contains the current page)</span>
          </span>
        ) : null}
        <ChevronIcon
          className={cn(
            "ml-auto h-3.5 w-3.5 shrink-0 text-nav-ink-muted transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <ul
          id={listId}
          className="relative mb-1 ml-[18px] mt-0.5 flex flex-col gap-0.5 border-l border-nav-border pl-2.5"
        >
          {section.items.map((item) => {
            const active = isActiveRoute(pathname, item.href)
            return (
              <li key={item.href} className="relative">
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute -left-[11.5px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-volt"
                  />
                ) : null}
                <Link
                  href={item.href}
                  prefetch
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-8 items-center rounded-pill px-3 text-[13px] transition-colors",
                    focusRing,
                    active
                      ? "bg-nav-selected font-semibold text-nav-ink"
                      : "text-nav-ink-2 hover:bg-nav-hover hover:text-nav-ink",
                  )}
                >
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}

/** Remembered open/closed state per group. A missing key = never touched. */
function useGroupState() {
  const [stored, setStored] = useState<Record<string, boolean>>({})

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(GROUPS_STORAGE_KEY)
      if (raw) setStored(JSON.parse(raw) as Record<string, boolean>)
    } catch {
      // Unavailable storage: every group starts closed.
    }
  }, [])

  const set = useCallback((id: string, open: boolean) => {
    setStored((prev) => {
      const next = { ...prev, [id]: open }
      try {
        window.localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Not persisted; still applies for this session.
      }
      return next
    })
  }, [])

  return { stored, set }
}

/* ------------------------------------------------------------------------ */

export function Sidebar({
  expanded,
  onExpand,
  onSearch,
}: {
  expanded: boolean
  onExpand: () => void
  onSearch: () => void
}) {
  const pathname = usePathname()
  const counts = useNavCounts()
  const groups = useGroupState()
  // Only what this person can use (NavItem.requires) and what works here (NavItem.channel).
  const { role } = useWorkspaceAccess()
  const { data: channels } = useChannels()
  const coreNav = navItemsFor(CORE_NAV, { role, channels })
  const navGroups = navFor(NAV_GROUPS, { role, channels })
  const { notSetUp } = useWax()
  const navRef = useRef<HTMLElement | null>(null)
  useTrackRecents(pathname)

  // Keep the current page's row on screen when an open group pushes it
  // below the fold.
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" })
  }, [pathname, groups.stored, expanded])

  // A group the user never touched opens itself when it holds the page.
  const isOpen = (section: NavSection) =>
    groups.stored[section.id] ?? sectionHasActive(pathname, section)

  return (
    <aside
      className={cn(
        "hidden shrink-0 flex-col overflow-hidden rounded-card bg-nav shadow-float md:flex",
        expanded ? PANEL_WIDTH : RAIL_WIDTH,
      )}
    >
      <div className={cn("shrink-0 pt-3", expanded ? "px-3" : "flex flex-col items-center")}>
        <WorkspaceSwitcher expanded={expanded} />
      </div>

      {/* Search hands off to the command palette (⌘K), so there is one search. */}
      <div className={cn("shrink-0 pb-1 pt-2.5", expanded ? "px-3" : "flex justify-center")}>
        {expanded ? (
          <button
            type="button"
            onClick={onSearch}
            aria-label="Search (opens the command palette)"
            className={cn(
              "flex h-10 w-full items-center gap-2.5 rounded-pill bg-nav-hover px-3.5 text-[13px] text-nav-ink-muted transition-colors hover:text-nav-ink-2",
              focusRing,
            )}
          >
            <SearchIcon className="h-4 w-4 shrink-0" />
            <span className="truncate">Search…</span>
            <kbd className="ml-auto shrink-0 rounded-md border border-nav-border px-1.5 py-0.5 font-sans text-[10px] font-medium text-nav-ink-2">
              ⌘K
            </kbd>
          </button>
        ) : (
          <Tooltip content="Search" shortcut="⌘ K" side="right">
            <button
              type="button"
              onClick={onSearch}
              aria-label="Search (opens the command palette)"
              className={cn(
                "flex h-10 w-10 items-center justify-center rounded-full text-nav-ink-muted transition-colors hover:bg-nav-hover hover:text-nav-ink",
                focusRing,
              )}
            >
              <SearchIcon className="h-[18px] w-[18px]" />
            </button>
          </Tooltip>
        )}
      </div>

      <nav
        ref={navRef}
        aria-label="Primary"
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2 [--scrollbar-thumb-hover:var(--nav-ink-muted)] [--scrollbar-thumb:var(--nav-border)]"
      >
        <ul className="flex flex-col gap-0.5">
          {coreNav.map((item) => (
            <li key={item.href}>
              <CoreRow
                item={{ ...item, count: counts[item.href] }}
                active={isActiveRoute(pathname, item.href)}
                expanded={expanded}
              />
            </li>
          ))}
        </ul>

        {expanded ? <RecentList /> : null}

        {expanded ? (
          <ul className="mt-4 flex flex-col gap-0.5 border-t border-nav-border pt-3">
            {navGroups.map((section) => (
              <Group
                key={section.id}
                section={section}
                open={isOpen(section)}
                onToggle={() => groups.set(section.id, !isOpen(section))}
                pathname={pathname}
              />
            ))}
          </ul>
        ) : (
          <ul className="mt-2 flex flex-col items-center gap-0.5 border-t border-nav-border pt-2">
            {navGroups.map((section) => {
              const holdsActive = sectionHasActive(pathname, section)
              return (
                <li key={section.id}>
                  <Tooltip
                    heading={section.label}
                    content={section.items.map((entry) => entry.label).join(" · ")}
                    side="right"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        groups.set(section.id, true)
                        onExpand()
                      }}
                      aria-label={`${section.label} (expands the sidebar)`}
                      className={cn(
                        "relative flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-nav-hover hover:text-nav-ink",
                        holdsActive ? "bg-nav-selected text-nav-ink" : "text-nav-ink-muted",
                        focusRing,
                      )}
                    >
                      <NavIcon href={GROUP_ICON[section.id] ?? ""} className="h-[18px] w-[18px]" />
                      {holdsActive ? (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-volt"
                        />
                      ) : null}
                    </button>
                  </Tooltip>
                </li>
              )
            })}
          </ul>
        )}
      </nav>

      {/* The assistant card — the one volt block on the panel. It promises an
          answer, so it is gone while no AI provider is connected; the page
          itself stays in the list and says why. */}
      <div className={cn("shrink-0 p-3 pt-1", notSetUp && "hidden")}>
        {expanded ? (
          <>
            {/* Full card on tall screens… */}
            <div className="relative overflow-hidden rounded-[20px] bg-volt p-3.5 text-volt-ink [@media(max-height:959px)]:hidden">
              <span
                aria-hidden="true"
                className="absolute -right-7 -top-7 h-24 w-24 rounded-full border-[10px] border-volt-ink/10"
              />
              <div className="relative flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-volt-ink text-volt [--wax-light:var(--volt-ink)]">
                  <WaxIcon className="h-4 w-4" />
                </span>
                <p className="text-[14.5px] font-semibold leading-tight">{WAX.ask}</p>
              </div>
              <p className="relative mt-2 pr-6 text-[12px] leading-snug text-volt-ink/70">
                Your AI assistant: answers and next steps from your own data.
              </p>
              <Link
                href="/app/ai"
                className="relative mt-3 flex h-9 items-center justify-center gap-2 rounded-pill bg-volt-ink text-[13px] font-semibold text-volt transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt-ink focus-visible:ring-offset-2 focus-visible:ring-offset-volt"
              >
                Open Wax
                <ArrowIcon className="h-3.5 w-3.5" />
              </Link>
            </div>
            {/* …one row on short ones, so the list keeps its room. */}
            <Link
              href="/app/ai"
              className="hidden h-12 items-center gap-2.5 rounded-pill bg-volt pl-2 pr-4 text-volt-ink transition-colors hover:bg-volt-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nav-brand focus-visible:ring-offset-2 focus-visible:ring-offset-nav [@media(max-height:959px)]:flex"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-volt-ink text-volt [--wax-light:var(--volt-ink)]">
                <WaxIcon className="h-4 w-4" />
              </span>
              <span className="text-[14px] font-semibold">{WAX.ask}</span>
              <ArrowIcon className="ml-auto h-4 w-4" />
            </Link>
          </>
        ) : (
          <Tooltip heading={WAX.ask} content="Your AI assistant" side="right">
            <Link
              href="/app/ai"
              aria-label="Ask Wax — open the AI assistant"
              className={cn(
                "mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-volt text-volt-ink [--wax-light:#fff]",
                focusRing,
              )}
            >
              <WaxIcon className="h-[18px] w-[18px]" />
            </Link>
          </Tooltip>
        )}
      </div>
    </aside>
  )
}
