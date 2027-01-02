import { FileTypeTile } from "@/components/files/file-tile"
import type { StoredFile } from "@/components/files/types"

/**
 * A file in a table. A long name is cut: it would push the other columns, and
 * the buttons in them, off the screen.
 */
export function FileName({ file }: { file: Pick<StoredFile, "fileName" | "mimeType"> }) {
  return (
    <span className="inline-flex items-center gap-3 font-semibold text-ink-primary">
      <FileTypeTile mimeType={file.mimeType} fileName={file.fileName} size="sm" />
      <span
        title={file.fileName}
        className="max-w-40 truncate group-hover:underline sm:max-w-60 2xl:max-w-md"
      >
        {file.fileName}
      </span>
    </span>
  )
}
