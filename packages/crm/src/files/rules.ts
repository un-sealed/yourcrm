/**
 * What the product says about names and kinds of files. Pure functions: the
 * service asks them, and so do tests.
 */

const MAX_NAME = 200
const MAX_EXTENSION = 16

/**
 * The name as people will see it. Typed by somebody and shown to others, so
 * it must not pretend: a line break or a mark that turns the reading direction
 * around can make `annual-report-fdp.exe` look like a PDF, and Windows ignores
 * dots and spaces at the end, which would hide the real extension from us.
 */
export function cleanFileName(typed: string): string {
  const name = typed
    // Half a surrogate pair: neither the database nor a link can hold it.
    .replace(/\p{Cs}/gu, "\ufffd")
    .normalize("NFC")
    .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\\/]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "")
    .trim()
  return shorten(name) || "file"
}

/** Keeps the extension: it says what the file is. */
function shorten(name: string): string {
  const letters = [...name]
  if (letters.length <= MAX_NAME) return name
  const extension = /\.[^.\s]{1,16}$/.exec(name)?.[0] ?? ""
  return letters.slice(0, MAX_NAME - extension.length).join("") + extension
}

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".")
  const extension = dot < 0 ? "" : fileName.slice(dot + 1).toLowerCase()
  return extension.length <= MAX_EXTENSION ? extension : ""
}

const UNKNOWN_TYPE = "application/octet-stream"

/** Browsers leave the type out when the computer does not know the extension. */
const TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  avif: "image/avif",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  pdf: "application/pdf",
  png: "image/png",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

/** `Text/Plain; charset=utf-8` becomes `text/plain`; what is no type at all, "unknown". */
export function normalizeMimeType(value: string | null | undefined): string {
  const type = (value ?? "").split(";")[0]?.trim().toLowerCase() ?? ""
  return type.length <= 128 && /^[a-z0-9][\w!#$&^.+-]*\/[a-z0-9][\w!#$&^.+-]*$/.test(type)
    ? type
    : UNKNOWN_TYPE
}

/** The type a file is stored under: what the browser says, or else what the name says. */
export function mimeTypeOf(fileName: string, claimed: string | null | undefined): string {
  const type = normalizeMimeType(claimed)
  return type === UNKNOWN_TYPE ? (TYPE_BY_EXTENSION[extensionOf(fileName)] ?? type) : type
}

/**
 * Files that run when a colleague opens them. A CRM has no use for them, and
 * one taken-over account could hand them to a whole company. Close to the list
 * mail services use.
 */
const PROGRAM_EXTENSIONS = new Set(
  (
    "ade adp apk app appx appxbundle bat cab chm cmd com command cpl deb dll dmg exe hta ins iso " +
    "isp jar jnlp js jse lnk mde msc msi msix msixbundle msp mst nsh pif pkg ps1 reg rpm scr sct " +
    "sh shb sys vb vbe vbs vhd vhdx wsc wsf wsh xll"
  ).split(" "),
)
const PROGRAM_TYPES = new Set([
  "application/hta",
  "application/java-archive",
  "application/javascript",
  "application/vnd.android.package-archive",
  "application/vnd.microsoft.portable-executable",
  "application/x-dosexec",
  "application/x-javascript",
  "application/x-ms-installer",
  "application/x-msdos-program",
  "application/x-msdownload",
  "application/x-msi",
  "application/x-sh",
  "text/javascript",
])

export function isProgram(fileName: string, mimeType: string): boolean {
  return PROGRAM_EXTENSIONS.has(extensionOf(fileName)) || PROGRAM_TYPES.has(mimeType)
}

const IMAGE_TYPES = new Set([
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
])

/**
 * What a browser may show instead of saving. Everything else is saved, SVG
 * above all: it is an image that can run scripts.
 */
export function previewOf(mimeType: string | null): "image" | "pdf" | null {
  if (mimeType === "application/pdf") return "pdf"
  return mimeType !== null && IMAGE_TYPES.has(mimeType) ? "image" : null
}

/** Types a browser would run if it ever opened them. */
const ACTIVE_TYPE = /(^|[/+.-])(x?html|xml|javascript|ecmascript|vbscript)($|[+-])/

/** The type a file is saved as. Pages and scripts travel as plain data. */
export function downloadTypeOf(mimeType: string | null): string {
  const type = normalizeMimeType(mimeType)
  return ACTIVE_TYPE.test(type) ? UNKNOWN_TYPE : type
}

/** `26214400` as `25 MB`. Whole numbers stay whole. */
export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"]
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1_024 && unit < units.length - 1) {
    value /= 1_024
    unit += 1
  }
  // Up, never down: "25 MB is too large, up to 25 MB" would be no help.
  const shown =
    value >= 100 || Number.isInteger(value) ? Math.ceil(value) : Math.ceil(value * 10) / 10
  return shown === 1 && unit === 0 ? "1 byte" : `${shown} ${units[unit]}`
}
