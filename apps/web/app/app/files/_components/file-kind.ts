/**
 * File "kind" for the type tiles in the files gallery and detail hero.
 * A kind is a short text label (always rendered, so the tile never relies on
 * colour alone) plus a fixed categorical series slot — colour follows the
 * kind, never the file's position in the list (spec §1).
 */
export type FileKind = "pdf" | "image" | "sheet" | "doc" | "media" | "archive" | "other"

export const FILE_KIND_LABEL: Record<FileKind, string> = {
  pdf: "PDF",
  image: "IMG",
  sheet: "XLS",
  doc: "DOC",
  media: "AV",
  archive: "ZIP",
  other: "FILE",
}

const EXTENSIONS: Record<string, FileKind> = {
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  heic: "image",
  csv: "sheet",
  xls: "sheet",
  xlsx: "sheet",
  ods: "sheet",
  numbers: "sheet",
  doc: "doc",
  docx: "doc",
  odt: "doc",
  rtf: "doc",
  txt: "doc",
  md: "doc",
  pages: "doc",
  ppt: "doc",
  pptx: "doc",
  key: "doc",
  mp3: "media",
  wav: "media",
  m4a: "media",
  mp4: "media",
  mov: "media",
  webm: "media",
  zip: "archive",
  gz: "archive",
  tar: "archive",
  rar: "archive",
  "7z": "archive",
}

/** Classify by MIME type first, then by file extension. */
export function fileKind(mimeType: string | null, fileName: string): FileKind {
  const mime = (mimeType ?? "").toLowerCase()
  if (mime === "application/pdf") return "pdf"
  if (mime.startsWith("image/")) return "image"
  if (mime.startsWith("audio/") || mime.startsWith("video/")) return "media"
  if (mime.includes("spreadsheet") || mime.includes("excel") || mime === "text/csv") return "sheet"
  if (mime.includes("zip") || mime.includes("compressed") || mime.includes("tar")) return "archive"
  if (
    mime.includes("word") ||
    mime.includes("document") ||
    mime.includes("presentation") ||
    mime.startsWith("text/")
  ) {
    return "doc"
  }
  const dot = fileName.lastIndexOf(".")
  if (dot > 0) {
    const ext = fileName.slice(dot + 1).toLowerCase()
    const byExt = EXTENSIONS[ext]
    if (byExt) return byExt
  }
  return "other"
}
