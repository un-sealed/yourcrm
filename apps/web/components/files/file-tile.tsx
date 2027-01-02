import { cn } from "@unsealed-crm/ui"
import { FILE_KIND_LABEL, fileKind, type FileKind } from "./file-kind"

const KIND_TONE: Record<FileKind, string> = {
  pdf: "bg-series-5 text-white",
  image: "bg-series-1 text-white",
  sheet: "bg-series-3 text-white",
  doc: "bg-series-4 text-white",
  media: "bg-series-2 text-white",
  archive: "bg-brand text-surface-1",
  other: "bg-surface-2 text-ink-secondary",
}

/**
 * Square file-type tile: a folded-page glyph with the kind label underneath.
 * The label is always shown, so the colour is never the only signal.
 */
export function FileTypeTile({
  mimeType,
  fileName,
  size = "md",
  className,
}: {
  mimeType: string | null
  fileName: string
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const kind = fileKind(mimeType, fileName)
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 flex-col items-center justify-center gap-0.5 font-bold tracking-wide",
        size === "sm" && "h-8 w-8 rounded-[10px] text-[8px]",
        size === "md" && "h-12 w-12 rounded-[14px] text-[9.5px]",
        size === "lg" && "h-[72px] w-[72px] rounded-[20px] text-[11px]",
        KIND_TONE[kind],
        className,
      )}
    >
      {size === "sm" ? null : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={size === "lg" ? "h-6 w-6" : "h-[18px] w-[18px]"}
        >
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5" />
        </svg>
      )}
      {FILE_KIND_LABEL[kind]}
    </span>
  )
}
