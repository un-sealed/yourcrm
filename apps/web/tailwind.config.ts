import type { Config } from "tailwindcss"

/**
 * Tailwind theme keys map 1:1 onto the "Ink & Volt" tokens in
 * `app/globals.css` (docs/design/DASHBOARD-REDESIGN.md §1). Every color value
 * is a `var(--…)` reference — no hex lives here or in any component.
 *
 * The legacy shadcn-style keys (`background`, `card`, `muted`, `accent`,
 * `popover`, …) are kept as aliases onto the same tokens so components
 * outside this redesign's scope keep rendering while sibling agents
 * restyle their pages.
 */
/**
 * A token colour that also supports Tailwind's opacity modifiers
 * (`ring-brand/10`, `bg-volt/25`). Plain `var(--x)` colours can't: Tailwind
 * has no channels to apply an alpha to, so every `/NN` class silently
 * generated nothing. `color-mix` against transparent applies the alpha to
 * any colour the variable holds; without a modifier `<alpha-value>` is 1 and
 * the colour is unchanged.
 */
function token(name: string): string {
  return `color-mix(in srgb, var(--${name}) calc(<alpha-value> * 100%), transparent)`
}

const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "../../packages/ui/src/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        // Manrope via next/font (app/layout.tsx), with a system fallback.
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      colors: {
        // Spec §1 — surfaces & ink.
        page: token("page"),
        surface: { 1: token("surface-1"), 2: token("surface-2") },
        ink: {
          primary: token("text-primary"),
          secondary: token("text-secondary"),
          muted: token("text-muted"),
        },
        border: { DEFAULT: token("border"), strong: token("border-strong") },
        // The navigation panel's own scale. Deliberately NOT an alias onto
        // `surface`/`ink`: the sidebar is a tinted ground with a raised active
        // pill (see globals.css), and naming it separately keeps nav styling
        // from drifting into page styling.
        nav: {
          DEFAULT: token("nav-bg"),
          hover: token("nav-hover"),
          selected: token("nav-selected"),
          active: token("nav-active"),
          "active-ink": token("nav-active-ink"),
          border: token("nav-border"),
          ink: token("nav-ink"),
          "ink-2": token("nav-ink-2"),
          "ink-muted": token("nav-ink-muted"),
          brand: token("nav-brand"),
        },
        // Spec §1 — brand & status.
        brand: {
          DEFAULT: token("brand"),
          hover: token("brand-hover"),
          soft: token("brand-soft"),
          deep: token("brand-deep"),
        },
        // The accent: a FILL under `volt-ink` text, never text on white.
        volt: {
          DEFAULT: token("volt"),
          hover: token("volt-hover"),
          soft: token("volt-soft"),
          ink: token("volt-ink"),
        },
        // The dark feature surface (hero cards) and its own ink scale.
        night: {
          DEFAULT: token("night"),
          2: token("night-2"),
          border: token("night-border"),
          ink: token("night-ink"),
          "ink-muted": token("night-ink-muted"),
        },
        good: { DEFAULT: token("good"), soft: token("good-soft") },
        bad: { DEFAULT: token("bad"), soft: token("bad-soft") },
        warn: { DEFAULT: token("warn"), soft: token("warn-soft") },
        info: { DEFAULT: token("info"), soft: token("info-soft") },
        // Spec §1 — categorical series, fixed slot order.
        series: {
          1: token("series-1"),
          2: token("series-2"),
          3: token("series-3"),
          4: token("series-4"),
          5: token("series-5"),
        },
        // Legacy aliases onto the spec tokens (see doc comment above).
        background: token("page"),
        foreground: token("text-primary"),
        primary: { DEFAULT: token("brand"), foreground: token("surface-1") },
        secondary: {
          DEFAULT: token("surface-2"),
          foreground: token("text-primary"),
        },
        muted: { DEFAULT: token("surface-2"), foreground: token("text-muted") },
        accent: {
          DEFAULT: token("surface-2"),
          foreground: token("text-secondary"),
        },
        destructive: {
          DEFAULT: token("bad"),
          foreground: token("surface-1"),
        },
        success: { DEFAULT: token("good"), foreground: token("surface-1") },
        warning: { DEFAULT: token("warn"), foreground: token("surface-1") },
        card: { DEFAULT: token("surface-1"), foreground: token("text-primary") },
        popover: {
          DEFAULT: token("surface-1"),
          foreground: token("text-primary"),
        },
        input: token("border-strong"),
        // Focus rings are `--border-strong` everywhere (spec §4 / hard rules),
        // including primitives from `@unsealed-crm/ui` that use `ring-ring`.
        ring: token("border-strong"),
        sidebar: {
          DEFAULT: token("surface-1"),
          foreground: token("text-secondary"),
          muted: token("text-muted"),
          accent: token("brand-soft"),
          "accent-foreground": token("brand"),
          border: token("border"),
        },
      },
      borderRadius: {
        card: "var(--radius-card)",
        ctl: "var(--radius-ctl)",
        pill: "var(--radius-pill)",
        md: "var(--radius-ctl)",
        lg: "var(--radius-card)",
        sm: "calc(var(--radius-ctl) - 4px)",
        xl: "var(--radius-card)",
      },
      boxShadow: {
        // NOTE: shadow keys must not match a `colors` key — Tailwind also
        // generates `shadow-<color>` utilities, and a shared name makes the
        // colour rule win over the shadow.
        xs: "0 1px 2px 0 rgb(15 23 42 / 0.05)",
        card: "var(--shadow-card)",
        panel: "var(--shadow-card)",
        pop: "var(--shadow-pop)",
        // Floating chrome (sidebar.tsx): the nav panel card + the active pill.
        float: "var(--shadow-nav-panel)",
        pill: "var(--shadow-nav-pill)",
      },
      keyframes: {
        // Floating panels (menus, select lists): a short settle into place.
        "pop-in": {
          from: { opacity: "0", transform: "translateY(-4px) scale(0.98)" },
          to: { opacity: "1", transform: "none" },
        },
        // Tooltips (packages/ui tooltip.tsx): slide in from the trigger side,
        // which the bubble sets as `--tooltip-from`.
        "tooltip-in": {
          from: { opacity: "0", transform: "var(--tooltip-from)" },
          to: { opacity: "1", transform: "none" },
        },
      },
      animation: {
        "pop-in": "pop-in 140ms cubic-bezier(0.2, 0.9, 0.3, 1)",
        "tooltip-in": "tooltip-in 120ms cubic-bezier(0.2, 0.9, 0.3, 1)",
      },
    },
  },
  plugins: [],
}

export default config
