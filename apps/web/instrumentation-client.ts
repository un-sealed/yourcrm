import { reloadOnce } from "@/lib/new-version"
import { reportError } from "@/lib/report-error"

/**
 * Next runs this before the app itself starts, so it also sees errors that
 * keep the app from starting. Error pages report what they catch themselves
 * (`components/page-error.tsx`); this is for everything that reaches nobody.
 */

window.addEventListener("error", (event) => {
  if (event.error) reportError(event.error)
})

window.addEventListener("unhandledrejection", (event) => {
  // Without a reason there is nothing in it that could help anybody.
  if (event.reason) reportError(event.reason)
})

// The page arrived, and a file it needs was replaced by a deploy a moment later. Only while it is
// still loading: afterwards somebody may be writing, and a reload would lose it.
window.addEventListener(
  "error",
  (event) => {
    const source =
      event.target instanceof HTMLScriptElement
        ? event.target.src
        : event.target instanceof HTMLLinkElement
          ? event.target.href
          : ""
    if (source.includes("/_next/static/") && document.readyState !== "complete") reloadOnce()
  },
  true,
)
