import { logger } from "@unsealed-crm/observability"
import { StorageUnavailableError } from "@unsealed-crm/storage"
import { errorEnvelope } from "@unsealed-crm/validation"
import type { Context } from "hono"
import type { AppEnv } from "../hono-env"

/** 503 in plain words when the storage does not answer, the reason in the log. Null for other errors. */
export function storageUnavailable(c: Context<AppEnv>, err: unknown): Response | null {
  if (!(err instanceof StorageUnavailableError)) return null
  const requestId = c.get("requestId") as string | undefined
  logger.error("the file storage did not answer", { requestId, error: String(err.cause) })
  const message = "The file storage is not available right now. Please try again in a few minutes."
  return c.json(errorEnvelope(err.code, message, requestId), 503)
}
