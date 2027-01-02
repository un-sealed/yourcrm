# "Ink & Volt" — the design system's single source of truth

Every agent working on the UI builds against THIS FILE. Do not invent
colours, radii, shadows or spacing. If something is missing here, say so in
your report rather than guessing — a second invented value is how a design
system dies.

Target: a soft grey canvas, white cards with generous radii, near-black ink
for primary actions and one dark "night" feature surface per screen, and a
single electric-lime accent (`--volt`). Big numbers are set light and large;
chrome is pill-shaped. This replaces the earlier blue "light SaaS" theme.

---

## 1. Tokens

Declared once in `apps/web/app/globals.css` (`:root`/`.light` and `.dark`),
consumed through Tailwind keys in `apps/web/tailwind.config.ts`. **Never
hardcode a hex in a component.**

### Surfaces & ink

| Token              | Light     | Dark      | Use                               |
| ------------------ | --------- | --------- | --------------------------------- |
| `--page`           | `#eeeeec` | `#0b0b0c` | canvas behind cards               |
| `--surface-1`      | `#ffffff` | `#161618` | cards                             |
| `--surface-2`      | `#f5f5f3` | `#1e1e21` | inset panels, table header, chips |
| `--border`         | `#e6e6e2` | `#26262a` | hairlines                         |
| `--border-strong`  | `#d2d2cc` | `#37373d` | inputs, focus ring                |
| `--text-primary`   | `#111113` | `#f4f4f5` |                                   |
| `--text-secondary` | `#5c5c63` | `#a3a3ab` |                                   |
| `--text-muted`     | `#8a8a91` | `#73737b` | captions, axis labels             |

### Brand, accent, night

| Token        | Light           | Dark             | Rule                                          |
| ------------ | --------------- | ---------------- | --------------------------------------------- |
| `--brand`    | `#111113` (ink) | `#c8f135` (volt) | primary buttons; text on it is `--surface-1`  |
| `--volt`     | `#c8f135`       | `#c8f135`        | **fill only**, always under `--volt-ink` text |
| `--volt-ink` | `#111113`       | `#111113`        | text/icons on volt                            |
| `--night`    | `#111113`       | `#050506`        | the hero surface; text is `--night-ink`       |

Volt has no contrast on white. It is never text on a light surface and
never a thin chart mark on white — only a fill (tiles, pills, the active nav
item, the hero progress bar) or a mark on the night surface.

**The Unsealed CRM mark** (`BrandMark` in `components/sidebar.tsx`) is an
opened seal: a ring broken at the top right with a volt dot breaking out.
The ring is `currentColor` — give it `text-nav-ink` on the nav and let it
inherit elsewhere; the dot is always volt (decorative, so the contrast rule
above doesn't apply). Favicon and app icons live in `public/icons/`
(`icon.svg` switches the ring colour with the OS theme; the PNGs are the
mark on an ink tile).

### Status (reserved — never a chart series)

`--good` / `--good-soft`, `--bad` / `--bad-soft`, `--warn`. Always paired with
a glyph (↑ ↓ →) or a label — never colour alone.

### Categorical series — fixed order, never cycled

Validated with the dataviz palette validator (lightness band, chroma floor,
CVD separation, normal-vision floor, contrast — all pass) on `#ffffff` and
`#17171a`.

| Slot | Light     | Dark      |
| ---- | --------- | --------- |
| 1    | `#6b4eff` | `#8b74ff` |
| 2    | `#e8650a` | `#d9711f` |
| 3    | `#0e9f8e` | `#179c8b` |
| 4    | `#3d7be0` | `#4a82e0` |
| 5    | `#d6336c` | `#d64a82` |

A 6th series folds into "Other". Colour follows the entity, never its rank.

### Radius, shadow, type

```
--radius-card: 24px   cards, popovers (menus use 20px)
--radius-ctl:  12px   inputs, menu rows
--radius-pill: 999px  buttons, chips, nav items, search
```

Shadows are near-invisible on light (`--shadow-card`); cards separate by
tone, not elevation. `--shadow-pop` is for menus and tooltips only.

Type: **Manrope** (next/font, bundled at build), variable `--font-sans`.
Display numbers: 34–54px, weight 300, tracking −0.03em, **proportional**
figures (tabular figures give commas a digit's width in Manrope). Table
columns of numbers use `tabular-nums`.

Textures: `.hatch` (on light surfaces) and `.hatch-night` (on night) — a
45° stripe for "remaining" and de-emphasised marks.

---

## 2. Shell

- **Sidebar**: an ink panel (`--nav-*`) floating on the canvas in both
  themes, 256px (72px icon rail collapsed; the toggle sits before the topbar
  search). Organised by frequency, not as one flat list
  (`components/nav-sections.ts`):
  - **Workspace switcher** at the top (mark, name, slug, menu).
  - **Core** — seven always-visible destinations with live badges (unread
    inbox, my open tasks due today). Active row: `--nav-selected` fill with
    the icon inside a volt disc.
  - **Recent** — the last three people/companies/deals/leads opened
    (`lib/recents.ts`, per-browser).
  - **Groups** — Sales, Engage, Service, Insights, Automate & AI, Settings:
    collapsible, remembered, auto-opened when they hold the current page;
    children hang off a guide line, the active child gets a volt tick.
  - The **Ask Unsealed** volt card — the only large volt fill on the panel;
    it folds to a single row on screens under 960px tall.
    Every page under `app/app` must be reachable from the nav or the ⌘K
    palette (enforced by `sidebar-nav.test.ts`).
- **Topbar**: not a bar. A row of floating white controls on the canvas —
  search pill (max 420px, ⌘K) left; Create (ink pill), theme, notifications
  (white 44px circles) and the account chip (avatar + name + email, menu
  with settings and sign out) right.
- **Content**: cards sit directly on the canvas; max-width 1440px; 16px
  gaps.
- **Mobile**: sidebar hidden below `md`; a floating ink tab bar with a volt
  active tab.

## 3. Dashboard (`/app/dashboard`)

```
date · "Good morning, <Name>" · subtitle          quick-action pills
┌ night hero (5/12) ──────┐ ┌ volt KPI ┐ ┌ KPI ┐
│ open pipeline, goal bar │ ├──────────┤ ├─────┤   (2×2, 7/12)
└─────────────────────────┘ └ KPI ─────┘ └ KPI ┘
┌ created vs won bars (8/12) ┐ ┌ this week (4/12) ┐
┌ recent deals table (8/12)  ┐ ┌ workspace setup  ┐
```

- **KPI tile**: label + icon circle top, value bottom (34px/300), delta
  chip + caption. One volt tile per row, the rest white. The whole tile
  links to its module.
- **Hero**: night surface, volt glow, value 54px/300, "converted" bar = volt
  fill over `.hatch-night`, volt + outline pill actions.
- **Bar charts**: built from flex columns (not SVG) so 4px rounded tops
  stay crisp at any width. Dashed recessive gridlines, no axis lines, 2px
  gap between adjacent fills, per-column hover tooltip, and a visually
  hidden table with the same numbers. Two series ⇒ a legend (pills with
  totals). Single series ⇒ the peak is solid `--brand`, the rest hatched,
  with one direct label.
- **Table**: inset container, `--surface-2` header row, 60px rows, stage
  as dot + label chip (won/lost use status tokens, others muted).

## 4. Page kit — how every module page is built

Primitives in `@unsealed-crm/ui` are already restyled (pill buttons, 40px inputs,
soft status badges, inset tables, ink pill tabs, volt empty states, floating
ink bulk bar). Page layout comes from `apps/web/components/page.tsx`.
**People is the reference for all three archetypes** — copy its structure:
`app/app/people/page.tsx`, `[id]/page.tsx`, `new/page.tsx`.

| Archetype                                                           | Structure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **List**                                                            | `PageHeader` (eyebrow = nav group as a pill with a volt dot, semibold title, muted one-line description, primary `ActionLink` with `PAGE_ICONS.plus`) → `ListToolbar` (`SearchInput`; `SavedViews` in `views`; `FilterBuilder` in `filters` with `activeFilters={countConditions(tree)}`; extra toggles/selects in `extra`) → `DataTable`. Primary column: `Monogram size="sm"` + bold name linking to the record.                                                                                                                                                    |
| **Detail**                                                          | `BackLink` (round arrow button + parent label; fills ink on hover) → `RecordHero` (monogram + `RecordHeader` children; `QuickAction` circles for real actions; destructive action last, `tone="danger"`, pushed right with `<span className="ml-auto" />`) → `DetailGrid` with `main` = `Card` holding `Tabs` (edit form, timeline…) and `side` = `Card`s of `PropertyList` facts / related items.                                                                                                                                                                    |
| **Create / edit**                                                   | `PageHeader` with `back` → `<form>` → `FormCard` of `FormSection`s (title + one-line description, fields on the right; two-up grids for short fields) → `FormActions` (ghost Cancel, primary submit), all inside `FormPage` (full `max-w-[1440px]`). On xl the form splits into main column + a sticky rail: required-field progress, numbered section steps (click to jump), the buttons stacked, and a Ctrl/⌘+Enter hint. Below xl the rail is the sticky bottom pill. Sections number themselves and turn into a volt check once their required fields are filled. |
| **Workspace** (inbox, chat, calendar, editors, settings, galleries) | `PageHeader` + purpose-built layout from `Card`s; reuse dashboard patterns (night hero, volt tile, hatched bars) only where there is real data.                                                                                                                                                                                                                                                                                                                                                                                                                       |

Rules for every page:

- `PageHeader` with `back`: the crumb row is a round back button, then `eyebrow › back.label`. Never a separate back pill above the header.
- The shell is exactly one viewport tall and the document never scrolls. Wrap screen-reader-only tables in a `div.sr-only`: `sr-only` on a `<table>` does not stop it growing tall, and that made the document scroll.
- Scrollbars: one slim rounded thumb on a clear track (globals.css). `<main>` keeps `scrollbar-gutter: stable`, so pages are the same width whether or not they scroll. Restyle a scroll area by overriding `--scrollbar-thumb` and `--scrollbar-thumb-hover`, never with `scrollbar-color`: in Chromium that disables the shared style.
- Page root: `mx-auto max-w-[1440px]`; forms use `FormPage`, which has the same width.
- Loading: skeletons shaped like the final layout (`rounded-card` blocks),
  not three grey bars. Error: `ErrorState` inside a `Card`, with `BackLink`
  on record pages. Empty: `EmptyState` with a clear first action.
- No legacy or raw colours: replace `text-muted-foreground`, `bg-muted`,
  `text-primary` links, `text-destructive`, `emerald-*`/`amber-*`/`sky-*`/
  `slate-*` with tokens (`text-ink-muted`, `bg-surface-2`, `text-ink-primary`
  - underline on hover, `text-bad`, `bg-good-soft text-good`, …).
- Sections are `Card`s with `CardHeader`; never a bordered `div` inside a
  card. Nested groupings use `bg-surface-2` panels with `rounded-[16px]`.
- Numbers in tables/columns use `tabular-nums`; display numbers do not.
- Keep every behaviour, API call, route, label a test depends on, and
  accessible name — this is a presentation pass.

## 5. Controls and popups

Every floating panel shares one surface (`floatingPanelClass` in
`packages/ui/src/floating.ts`): 20px radius, hairline border, pop shadow and
a 140ms `animate-pop-in`. Panels anchored to a trigger use the browser's
popover top layer (`useAnchoredPopover`), so a card's `overflow-hidden` or a
dialog never clips them; they flip above the trigger when there is no room.

| Control             | Built as                                         | Notes                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Select`            | Styled list over a transparent native `<select>` | The native element keeps the value, label, form data, `onChange` and e2e `selectOption`; touch opens the platform picker. Selected row: semibold + volt check disc. Lists over 8 options get a filter field. Arrow keys, Home/End, type-ahead, Escape. |
| `Menu` / `MenuItem` | Trigger render-prop + `role="menu"` panel        | Items take `icon` (shown in a disc that turns volt on focus), `description`, `shortcut`, `tone="danger"`. `tone="night"` for the sidebar. Create, account and workspace menus use it.                                                                  |
| `Combobox`          | Search input + top-layer listbox                 | Same row and check styling as `Select`.                                                                                                                                                                                                                |
| `Checkbox`          | Native, `appearance-none`                        | Fills brand (ink; volt in dark) with the `--checkbox-check` / `--checkbox-dash` marks.                                                                                                                                                                 |
| Date / time inputs  | Native                                           | Our calendar/clock glyph in a round hover button; a click anywhere opens the picker (`openNativePicker`).                                                                                                                                              |
| Icons in buttons    | `CloseGlyph`, `SortGlyph`                        | Never the ✕ / ▲▼ text characters, which Manrope lacks.                                                                                                                                                                                                 |
| `Tooltip`           | Wraps one trigger; top-layer `role="tooltip"`    | Ink bubble with an arrow, optional `heading` and `shortcut` chips. Prefers `side`, flips when there is no room. 350ms hover delay (instant when moving between triggers, or on keyboard focus); never on touch. Replaces native `title`.               |

## 6. Hard rules

- No dual-axis charts. Sequential = one hue; diverging = two hues + grey.
- Every chart with ≥2 series ships a legend; text wears text tokens, never
  the series colour.
- Dark mode is selected values, not a filter.
- Keyboard: every control is reachable, dialogs/menus close on Escape,
  focus is always visible.
- An outer outline is a `border`, never an outer `ring-1`: a ring is a
  box-shadow drawn outside the box, so any `overflow-auto`/`overflow-x-auto`
  ancestor clips it (the month grid lost its side edges this way). `ring-inset`
  is fine.
