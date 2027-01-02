import { toast } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import type { FileLink } from "./types"

/** Links are good for a few minutes only, so each one is asked for when it is needed. */
function linkTo(id: string, kind: "download" | "preview"): Promise<FileLink> {
  return apiFetch<FileLink>(`/api/v1/files/${id}/${kind}-url`)
}

function complain(title: string, error: unknown): void {
  toast({
    title,
    description: error instanceof ApiError && error.message ? error.message : "Please try again.",
    tone: "error",
  })
}

/** An upload is running, or something that was typed is not saved: then the browser asks first. */
function leavingIsGuarded(): boolean {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
}

export async function downloadFile(id: string): Promise<void> {
  try {
    const { url } = await linkTo(id, "download")
    if (!leavingIsGuarded()) {
      // The storage answers with "save this", so the page stays where it is.
      window.location.assign(url)
      return
    }
    // The browser would take that for leaving the page. In a frame of its own it does not.
    const frame = document.createElement("iframe")
    frame.hidden = true
    frame.src = url
    document.body.append(frame)
    setTimeout(() => frame.remove(), 60_000)
  } catch (error) {
    complain("Could not download the file", error)
  }
}

/** Shows a picture or a PDF in a tab of its own. */
export async function openFile(id: string): Promise<void> {
  // Opened before asking for the link: afterwards browsers take it for an unwanted pop-up.
  const tab = window.open("", "_blank")
  try {
    const { url } = await linkTo(id, "preview")
    if (tab) {
      tab.opener = null
      tab.location.replace(url)
    } else {
      window.location.assign(url)
    }
  } catch (error) {
    tab?.close()
    complain("Could not open the file", error)
  }
}

export function previewLink(id: string): Promise<FileLink> {
  return linkTo(id, "preview")
}
