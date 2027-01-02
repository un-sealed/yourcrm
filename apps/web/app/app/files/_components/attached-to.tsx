import Link from "next/link"
import { attachment, type StoredFile } from "@/components/files/types"

/** The record a file hangs on, by name. */
export function AttachedTo({ file }: { file: Pick<StoredFile, "attachedTo"> }) {
  const record = attachment(file)
  if (!record) return <span className="text-ink-muted">Not attached</span>
  return (
    <span className="text-ink-secondary">
      {record.kind}{" "}
      <Link href={record.href} className="font-medium text-ink-primary hover:underline">
        {record.name}
      </Link>
    </span>
  )
}
