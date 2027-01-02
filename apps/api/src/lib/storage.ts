import { logger } from "@unsealed-crm/observability"
import {
  StorageService,
  StorageUnavailableError,
  storageConfigFromEnv,
} from "@unsealed-crm/storage"
import { errorEnvelope } from "@unsealed-crm/validation"
import type { Context } from "hono"
import { getEnv } from "../env"
import type { AppEnv } from "../hono-env"

let storage: StorageService | undefined

/**
 * The file storage of this process. One for everything, because each has its
 * own connections. Made on first use, so that tests can mount the routes
 * without one.
 */
export function getStorage(): StorageService {
  return (storage ??= new StorageService(storageConfigFromEnv(getEnv())))
}

/** 503 in plain words when the storage does not answer, the reason in the log. Null for other errors. */
export function storageUnavailable(c: Context<AppEnv>, err: unknown): Response | null {
  if (!(err instanceof StorageUnavailableError)) return null
  const requestId = c.get("requestId") as string | undefined
  logger.error("the file storage did not answer", { requestId, error: String(err.cause) })
  const message = "The file storage is not available right now. Please try again in a few minutes."
  return c.json(errorEnvelope(err.code, message, requestId), 503)
}
