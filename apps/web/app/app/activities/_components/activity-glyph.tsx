import { cn } from "@unsealed-crm/ui"
import { Icon, PAGE_ICONS } from "@/components/page"

/** Line icons per activity type (fallback: a note). */
const TYPE_ICONS: Record<string, React.ReactNode> = {
  note: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6M8 13h8M8 17h5" />
    </>
  ),
  call: PAGE_ICONS.phone,
  meeting: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  email: PAGE_ICONS.mail,
}

export function activityIcon(type: string): React.ReactNode {
  return TYPE_ICONS[type] ?? TYPE_ICONS.note
}

/** Round type glyph used in place of a monogram for activity rows. */
export function ActivityGlyph({
  type,
  size = "sm",
  className,
}: {
  type: string
  size?: "sm" | "lg"
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-primary",
        size === "sm" ? "h-8 w-8" : "h-11 w-11",
        className,
      )}
    >
      <Icon className={size === "sm" ? "h-4 w-4" : "h-5 w-5"}>{activityIcon(type)}</Icon>
    </span>
  )
}
