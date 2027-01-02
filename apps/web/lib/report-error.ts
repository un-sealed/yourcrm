import { publicApiUrl } from "./env"
import { newReference } from "./reference"

/**
 * Crash reports from browsers (`POST /api/v1/client-errors`).
 *
 * A report says what broke and where in our code. It must never say who was
 * there or what they typed, so texts are cleaned before they leave the
 * browser, and the API cleans them once more before it logs them.
 */

export type ErrorReport = {
  message: string
  name?: string
  stack?: string
  path?: string
  release?: string
}

/** A page that breaks in a loop must not become a flood. */
const MAX_REPORTS_PER_PAGE_LOAD = 10

const MAX_MESSAGE = 500
const MAX_STACK = 8_000

/**
 * Removes what could come from a record or a form. Browsers quote the data
 * they could not handle (`Unexpected token 'A', "Ada Love"... is not valid
 * JSON`), always in double quotes; names of our own code come in single ones.
 */
export function cleanText(text: string): string {
  return text
    .replace(/"[^"]*"?/g, '"…"')
    .replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*/g, "$1")
    .replace(/[^\s@'(<]{1,64}@[^\s@'()<>]{1,255}\.[a-z]{2,24}/gi, "[email]")
    .replace(/\+?\d[\d ().-]{7,}\d/g, "[number]")
}

/** Stack frames name our files and functions only. The text above them repeats the message. */
function cleanStack(stack: string): string {
  const lines = stack.split("\n")
  // Chromium: "    at run (https://…)". Firefox and Safari: "run@https://…".
  const first = lines.findIndex((line) => /^\s+at |@\S*:\d+:\d+$/.test(line))
  if (first === -1) return ""
  return lines
    .slice(first)
    .map((line) => line.replace(/[?#][^\s):]*/g, ""))
    .join("\n")
    .slice(0, MAX_STACK)
}

/** What the browser says when nothing is wrong with the app. */
const NOT_OURS =
  /^(ResizeObserver loop|Script error\.?$|Failed to fetch$|Load failed$|NetworkError when attempting|network error$|The network connection was lost|cancelled$)/i

type Described = { name: string; message: string; stack: string }

function describe(error: unknown): Described {
  if (error instanceof Error) {
    return { name: error.name || "Error", message: error.message, stack: error.stack ?? "" }
  }
  // Somebody threw something else. Its content could be anything, so only its kind is told.
  return { name: "NotAnError", message: `Thrown value of type ${typeof error}`, stack: "" }
}

/** The request id of a failed API call (`ApiError`). The API has logged that failure already. */
function apiRequestId(error: unknown): string | null | undefined {
  if (!(error instanceof Error) || error.name !== "ApiError") return undefined
  return (error as Error & { requestId?: string }).requestId ?? null
}

/** Set by Next on errors that happened while the web server rendered the page, and logged there. */
function serverDigest(error: unknown): string | null {
  const digest = (error as { digest?: unknown } | null)?.digest
  return typeof digest === "string" && digest !== "" ? digest : null
}

export type ReporterDependencies = {
  send: (report: ErrorReport, reference: string) => void
  path: () => string
  release: () => string | undefined
  online: () => boolean
}

/**
 * Returns the reference to show with the error: the code under which a server
 * log has it. Null when no log does, and then there is nothing to show.
 */
export type Reporter = (error: unknown) => string | null

export function createReporter({ send, path, release, online }: ReporterDependencies): Reporter {
  const references = new Map<string, string>()

  return (error) => {
    const requestId = apiRequestId(error)
    if (requestId !== undefined) return requestId

    const digest = serverDigest(error)
    if (digest) return digest

    const { name, message, stack } = describe(error)
    if (name === "AbortError" || NOT_OURS.test(message)) return null
    if (/\b(chrome|moz|safari-web)-extension:\/\//.test(stack)) return null

    const frames = cleanStack(stack)
    const text = cleanText(message).slice(0, MAX_MESSAGE).trim() || name
    // An error boundary and the window can both see one error, and a broken list breaks per row.
    const fingerprint = [name, text, frames.split("\n", 1)[0]].join("|")
    const known = references.get(fingerprint)
    if (known) return known
    if (references.size >= MAX_REPORTS_PER_PAGE_LOAD) return null
    // Nothing leaves this computer now, so no log would know the code.
    if (!online()) return null

    const reference = newReference()
    references.set(fingerprint, reference)
    send(
      {
        message: text,
        name: name.slice(0, 100),
        ...(frames === "" ? {} : { stack: frames }),
        path: path().slice(0, 500),
        ...(release() ? { release: release() } : {}),
      },
      reference,
    )
    return reference
  }
}

// Read once, at the start: when the whole page fails, the element that says it is replaced too.
const release =
  typeof document === "undefined" ? undefined : document.documentElement.dataset.release

/** The one reporter of this page load. */
export const reportError: Reporter = createReporter({
  send: (report, reference) => {
    void fetch(`${publicApiUrl()}/api/v1/client-errors`, {
      method: "POST",
      // No cookie: the report must not say who was here, and it then also arrives while the API
      // cannot look up sessions.
      credentials: "omit",
      // Lets it finish when the person leaves the broken page at once.
      keepalive: true,
      headers: { "content-type": "application/json", "x-request-id": reference },
      body: JSON.stringify(report),
    }).catch(() => {
      // Reporting is best effort. An error about it would only be reported again.
    })
  },
  path: () => window.location.pathname,
  release: () => release,
  online: () => navigator.onLine,
})
