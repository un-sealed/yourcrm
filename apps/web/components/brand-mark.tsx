import { cn } from "@unsealed-crm/ui"

/**
 * The Unsealed CRM mark: an opened seal — a ring broken at the top right with
 * the volt dot breaking out of it. The ring follows `currentColor`, so it reads
 * on the light canvas, the dark nav and the night hero alike. Keep in sync with
 * public/icons/icon.svg and the fixed-colour files for use outside the app
 * (emails, docs, marketing) in public/brand/: `*-on-light.svg` has the ink
 * ring for light backgrounds, `*-on-dark.svg` the light ring for dark ones.
 *
 * In its own file, so that public pages do not load the sidebar for it.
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
