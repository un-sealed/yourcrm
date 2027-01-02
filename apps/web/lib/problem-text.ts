import { ApiError } from "./api-client"

/** Trouble on our side that the person can do something about, so the API's own words are better. */
const EXPLAINED_BY_API = new Set([
  "MAIL_NOT_CONFIGURED",
  "MAIL_SEND_FAILED",
  "TWO_STEP_UNAVAILABLE",
])

/** What to tell somebody whose request failed, in words that say what to do next. */
export function problemText(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "We can't reach Unsealed CRM. Check your connection and try again."
  }
  // The API knows whether that means minutes or tomorrow. A proxy in front of it does not.
  if (error.status === 429 && error.code !== "RATE_LIMITED") {
    return "Too many attempts. Wait a few minutes, then try again."
  }
  if (error.status >= 500 && !EXPLAINED_BY_API.has(error.code)) {
    return "Something went wrong on our side. Try again in a moment."
  }
  return error.message
}

/** The API says what happened and then what to do. For a page whose heading says the first part. */
export function whatToDo(message: string): string {
  return message.split(". ").slice(1).join(". ")
}
