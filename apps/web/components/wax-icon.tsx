/**
 * The Wax robot: a rounded head with two antenna ears and a dark visor
 * with one scanning light. Animated by the `wax-*` classes in
 * `app/globals.css`:
 *
 *  - idle: the light glides along the visor and the ears twitch now and then;
 *  - `wax-thinking` on any ancestor: the light scans fast, stretching as it
 *    goes, and the ears twitch quickly;
 *  - hovering a link or button that holds it perks the ears.
 *
 * The light is a solid shape, not a mask cut-out: masks with animated
 * contents rendered as grey smears in Chromium. Its colour comes from
 * `--wax-light` (default: the card surface, so it reads as a window in the
 * visor). Set it where the icon sits on a coloured chip, e.g.
 * `[--wax-light:#fff]` on volt, `[--wax-light:var(--volt-ink)]` on ink.
 *
 * Every keyframe rests on its neutral frame, so `prefers-reduced-motion`
 * leaves a still robot.
 */

/**
 * Glyph only (no `<svg>`), for the app's 24×24 stroke-icon wrappers
 * (`Icon`, dashboard quick actions).
 */
export function WaxGlyph() {
  return (
    <>
      <g className="wax-ear-l">
        <path d="M8.6 7 7.2 3" />
        <circle cx="7" cy="2.6" r="1.3" fill="currentColor" stroke="none" />
      </g>
      <g className="wax-ear-r">
        <path d="M15.4 7l1.4-4" />
        <circle cx="17" cy="2.6" r="1.3" fill="currentColor" stroke="none" />
      </g>
      <rect x="3.2" y="7" width="17.6" height="14" rx="4.8" />
      <path d="M1.4 12.4v3.2M22.6 12.4v3.2M10 18.2h4" />
      <rect x="5.4" y="9.8" width="13.2" height="6" rx="3" fill="currentColor" stroke="none" />
      <rect className="wax-light" x="10.3" y="11.3" width="3.4" height="3" rx="1.5" stroke="none" />
    </>
  )
}

/** Standalone Wax robot. `thinking` swaps the idle glide for a busy scan. */
export function WaxIcon({ className, thinking }: { className?: string; thinking?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`overflow-visible ${thinking ? "wax-thinking " : ""}${className ?? "h-[18px] w-[18px]"}`}
    >
      <WaxGlyph />
    </svg>
  )
}
