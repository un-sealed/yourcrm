import { StorageService, storageConfigFromEnv } from "@unsealed-crm/storage"
import { getEnv } from "../env"

let storage: StorageService | undefined

/**
 * The file storage of this process. One for everything, because each has its
 * own connections. Made on first use, so that tests can mount the routes
 * without one.
 */
export function getStorage(): StorageService {
  return (storage ??= new StorageService(storageConfigFromEnv(getEnv())))
}
