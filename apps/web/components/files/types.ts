/** Records a file can hang on. */
export type FileSubjectType = "person" | "company" | "deal" | "ticket"

export type FileSubject = { type: FileSubjectType; id: string }

/** A file as `/api/v1/files` returns it. Where it is stored is never told. */
export type StoredFile = {
  id: string
  workspaceId: string
  fileName: string
  mimeType: string | null
  sizeBytes: number
  /** What a browser may show instead of saving it. */
  preview: "image" | "pdf" | null
  subjectType: string | null
  subjectId: string | null
  /** The record it hangs on, or the email it travelled with (then `id` is the conversation). */
  attachedTo: { type: string; id: string; name: string } | null
  ownerId: string | null
  description: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export type StoredFilesPage = {
  data: StoredFile[]
  pagination: { nextCursor: string | null; limit: number }
}

export type FileLimits = {
  maxFileBytes: number
  usedBytes: number
  /** Null = no limit. */
  workspaceBytes: number | null
}

/** A link that is good for a few minutes. */
export type FileLink = { url: string; expiresAt: string }

export type UploadLink = {
  url: string
  method: "PUT"
  /** Exactly these belong on the request, the link is only good for them. */
  headers: Record<string, string>
  expiresAt: string
}

export type StartedUpload = { id: string; upload: UploadLink }

/** `26214400` as `25 MB`. Rounds up, like the sentences of the API (`crm/src/files/rules.ts`). */
export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"]
  let value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  let unit = 0
  while (value >= 1_024 && unit < units.length - 1) {
    value /= 1_024
    unit += 1
  }
  const shown =
    value >= 100 || Number.isInteger(value) ? Math.ceil(value) : Math.ceil(value * 10) / 10
  return shown === 1 && unit === 0 ? "1 byte" : `${shown} ${units[unit]}`
}

const ATTACHED_TO: Record<string, { label: string; href: string }> = {
  person: { label: "Person", href: "/app/people" },
  company: { label: "Company", href: "/app/companies" },
  deal: { label: "Deal", href: "/app/deals" },
  ticket: { label: "Ticket", href: "/app/tickets" },
  email: { label: "Email", href: "/app/email" },
}

/** What a file hangs on, in words and as a link; null when it stands alone. */
export function attachment(
  file: Pick<StoredFile, "attachedTo">,
): { kind: string; name: string; href: string } | null {
  const record = file.attachedTo
  const known = record === null ? undefined : ATTACHED_TO[record.type]
  if (!record || !known) return null
  return {
    kind: known.label,
    name: record.name.trim() === "" ? `${known.label} without a name` : record.name,
    href: `${known.href}/${record.id}`,
  }
}
