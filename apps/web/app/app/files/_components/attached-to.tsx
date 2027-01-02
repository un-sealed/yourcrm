import Link from "next/link"
import { attachment, type StoredFile } from "@/components/files/types"

/** The record a file hangs on, by name. A long name is cut, as the name of the file is. */
export function AttachedTo({ file }: { file: Pick<StoredFile, "attachedTo"> }) {
  const record = attachment(file)
  if (!record) return <span className="text-ink-muted">Not attached</span>
  return (
    <span
      title={`${record.kind} ${record.name}`}
      className="block max-w-52 truncate text-ink-secondary 2xl:max-w-sm"
    >
      {record.kind}{" "}
      <Link href={record.href} className="font-medium text-ink-primary hover:underline">
        {record.name}
      </Link>
    </span>
  )
}
