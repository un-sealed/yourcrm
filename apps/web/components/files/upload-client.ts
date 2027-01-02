import { ApiError, apiFetch } from "@/lib/api-client"
import { isOffline } from "@/lib/offline"
import type { FileSubject, StartedUpload, StoredFile, UploadLink } from "./types"

/**
 * One file on its way into the storage: ask the API for a link, send the file
 * straight to the storage, then have the API look at what arrived. Until that
 * last step nobody can see the file.
 */

export type UploadSource = {
  file: File
  subject?: FileSubject
  /** Chosen for an email: nobody else sees the file before that email is sent. */
  forEmail?: boolean
}

export type UploadProgress = { phase: "uploading" | "checking"; sentBytes: number }

export type Upload = {
  /** May be called again after a failure, and goes on where the last try stopped. */
  run: (report: (progress: UploadProgress) => void) => Promise<StoredFile>
  /** Null when it is gone; the file when it had already arrived. Never fails. */
  cancel: () => Promise<StoredFile | null>
}

/** Why an upload stopped. The message is for people. */
export class UploadError extends Error {
  constructor(
    message: string,
    /** Would the same file have a chance if it were sent again? */
    readonly canRetry: boolean,
  ) {
    super(message)
    this.name = "UploadError"
  }
}

export type UploadPorts = {
  start: (source: UploadSource) => Promise<StartedUpload>
  renew: (id: string) => Promise<StartedUpload>
  confirm: (id: string, forEmail: boolean) => Promise<StoredFile>
  cancel: (id: string) => Promise<unknown>
  /** The status the storage answered with, 0 when no answer came. */
  send: (
    link: UploadLink,
    file: File,
    options: { onProgress: (sentBytes: number) => void; signal: AbortSignal },
  ) => Promise<number>
}

const API = "/api/v1/files/uploads"

const browserPorts: UploadPorts = {
  start: ({ file, subject }) =>
    apiFetch<StartedUpload>(API, {
      method: "POST",
      body: {
        fileName: file.name,
        sizeBytes: file.size,
        mimeType: file.type === "" ? null : file.type,
        ...(subject ? { subjectType: subject.type, subjectId: subject.id } : {}),
      },
    }),
  renew: (id) => apiFetch<StartedUpload>(`${API}/${id}/renew`, { method: "POST" }),
  confirm: (id, forEmail) =>
    apiFetch<StoredFile>(`${API}/${id}/confirm`, { method: "POST", body: { forEmail } }),
  cancel: (id) => apiFetch(`${API}/${id}`, { method: "DELETE" }),
  send: sendToStorage,
}

/**
 * For a file that was taken out of an email. Nobody has to wait for it: if it
 * fails, the server removes the file when the email was not sent in a week.
 */
export function takeBackUpload(id: string): void {
  void browserPorts.cancel(id).catch(() => undefined)
}

/** XMLHttpRequest, because `fetch` does not tell how much of a file has been sent. */
function sendToStorage(
  link: UploadLink,
  file: File,
  { onProgress, signal }: { onProgress: (sentBytes: number) => void; signal: AbortSignal },
): Promise<number> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest()
    request.open(link.method, link.url)
    for (const [name, value] of Object.entries(link.headers)) request.setRequestHeader(name, value)
    request.upload.onprogress = (event) => onProgress(event.loaded)
    request.onload = () => resolve(request.status)
    request.onerror = () => resolve(0)
    request.onabort = () => resolve(0)
    signal.addEventListener("abort", () => request.abort(), { once: true })
    request.send(file)
  })
}

/** Answers that stay the same however often the same file is offered. */
const FINAL = new Set([
  "FILE_TOO_LARGE",
  "FILE_TYPE_NOT_ALLOWED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION_ERROR",
])

const OFFLINE = "You are offline. Reconnect and try again."

function codeOf(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null
}

/** What went wrong with one of the questions to the API. */
function explain(error: unknown): UploadError {
  if (error instanceof UploadError) return error
  if (isOffline()) return new UploadError(OFFLINE, true)
  if (error instanceof ApiError) {
    // Without an answer in our own format there is no sentence for people in it.
    return error.code === "REQUEST_FAILED"
      ? new UploadError("Something went wrong. Please try again.", true)
      : new UploadError(error.message, !FINAL.has(error.code))
  }
  return new UploadError("Could not reach the server. Check your connection and try again.", true)
}

/** A file that was moved or changed after it was chosen can no longer be read, nor can a folder. */
async function isReadable(file: File): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer()
    return true
  } catch {
    return false
  }
}

async function explainStatus(status: number, file: File): Promise<UploadError> {
  if (isOffline()) return new UploadError(OFFLINE, true)
  if (!(await isReadable(file))) {
    return new UploadError(
      "This file can no longer be read. It may have been moved or changed. Choose it again.",
      false,
    )
  }
  return status === 0
    ? new UploadError(
        "Could not reach the file storage. Check your connection and try again.",
        true,
      )
    : new UploadError("The file storage did not take this file. Please try again.", true)
}

export function createUpload(source: UploadSource, ports: UploadPorts = browserPorts): Upload {
  const { file, forEmail = false } = source
  const stop = new AbortController()
  /** Known once the server has made room for the file. */
  let id: string | null = null
  let starting: Promise<StartedUpload> | null = null
  /** All of it was sent. It may be there although we never heard so. */
  let sentAll = false

  function throwIfCanceled(): void {
    if (stop.signal.aborted) throw new UploadError("The upload was canceled.", false)
  }

  /** The file, when the last try was cut off only after everything had arrived. */
  async function arrived(): Promise<StoredFile | null> {
    if (id === null || !sentAll) return null
    try {
      return await ports.confirm(id, forEmail)
    } catch (error) {
      const code = codeOf(error)
      if (code !== "UPLOAD_INCOMPLETE" && code !== "UPLOAD_MISMATCH") throw error
      sentAll = false
      return null
    }
  }

  /** A link that was made just now. Null when the file needs none any more. */
  async function freshLink(): Promise<UploadLink | null> {
    if (id !== null) {
      try {
        return (await ports.renew(id)).upload
      } catch (error) {
        const code = codeOf(error)
        if (code === "UPLOAD_FINISHED") return null
        // The server drops uploads nobody finishes. This one starts over.
        if (code !== "NOT_FOUND") throw error
        id = null
      }
    }
    starting = ports.start(source)
    const started = await starting
    id = started.id
    return started.upload
  }

  async function attempt(report: (progress: UploadProgress) => void): Promise<StoredFile> {
    for (let secondTry = false; ; secondTry = true) {
      const there = await arrived()
      if (there) return there
      throwIfCanceled()
      const link = await freshLink()
      throwIfCanceled()
      if (link) {
        const status = await ports.send(link, file, {
          signal: stop.signal,
          onProgress: (sentBytes) => {
            sentAll = sentBytes >= file.size
            report({ phase: "uploading", sentBytes })
          },
        })
        throwIfCanceled()
        if (status < 200 || status > 299) {
          if (status !== 0) sentAll = false
          // 403 means that the link ran out. Storage that hangs up on a large file as soon as it
          // sees that leaves us without any answer, so that gets one more try as well.
          const worthIt = status === 403 || status === 0
          const problem = await explainStatus(status, file)
          if (secondTry || !worthIt || !problem.canRetry || isOffline()) throw problem
          continue
        }
        sentAll = true
      }
      report({ phase: "checking", sentBytes: file.size })
      // `id` is set: a link without one does not exist.
      return ports.confirm(id as string, forEmail)
    }
  }

  return {
    async run(report) {
      if (file.size === 0) throw new UploadError("This file is empty.", false)
      try {
        return await attempt(report)
      } catch (error) {
        throw explain(error)
      }
    },

    async cancel() {
      stop.abort()
      // Without the id nobody could give back the room the server is making right now.
      await starting?.catch(() => undefined)
      if (id === null) return null
      try {
        await ports.cancel(id)
        return null
      } catch (error) {
        // Not heard is fine too: unfinished uploads are cleaned up on the server.
        if (codeOf(error) !== "UPLOAD_FINISHED") return null
        return ports.confirm(id, forEmail).catch(() => null)
      }
    },
  }
}
