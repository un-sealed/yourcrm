import { ApiError } from "./api-client"

/** Trouble on our side that the person can do something about, so the API's own words are better. */
const EXPLAINED_BY_API = new Set(["MAIL_NOT_CONFIGURED", "MAIL_SEND_FAILED"])

/** What to tell somebody whose request failed, in words that say what to do next. */
export function problemText(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "We can't reach Unsealed CRM. Check your connection and try again."
  }
  if (error.status === 429) return "Too many attempts. Wait a few minutes, then try again."
  if (error.status >= 500 && !EXPLAINED_BY_API.has(error.code)) {
    return "Something went wrong on our side. Try again in a moment."
  }
  return error.message
}
