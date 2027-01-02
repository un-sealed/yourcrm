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

/** Names people know. Where several share one, the extension is not worth telling apart. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  pdf: "PDF document",
  png: "PNG image",
  jpg: "JPEG image",
  jpeg: "JPEG image",
  gif: "GIF image",
  webp: "WebP image",
  svg: "SVG image",
  csv: "CSV table",
  xls: "Excel sheet",
  xlsx: "Excel sheet",
  doc: "Word document",
  docx: "Word document",
  ppt: "PowerPoint slides",
  pptx: "PowerPoint slides",
  txt: "Text file",
  md: "Text file",
  zip: "ZIP archive",
}

const KIND_NAMES: Record<Exclude<FileKind, "other">, string> = {
  pdf: "PDF document",
  image: "Image",
  sheet: "Spreadsheet",
  doc: "Document",
  media: "Audio or video",
  archive: "Archive",
}

/** `application/vnd.openxmlformats-…` as people would say it. */
export function fileTypeName(mimeType: string | null, fileName: string): string {
  const kind = fileKind(mimeType, fileName)
  const dot = fileName.lastIndexOf(".")
  const extension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ""
  // Only when both agree: a picture called `notes.txt` is still a picture.
  if (EXTENSIONS[extension] === kind && TYPE_NAMES[extension]) return TYPE_NAMES[extension]
  if (kind !== "other") return KIND_NAMES[kind]
  return /^[a-z0-9]{1,8}$/.test(extension) ? `${extension.toUpperCase()} file` : "File"
}
