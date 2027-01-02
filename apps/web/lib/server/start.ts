import { recordPeerAddresses } from "./client-address"
import { getWebSettings } from "./settings"

/** What has to happen once, before the web server answers its first request. */
export function prepareServer(): void {
  recordPeerAddresses()
  try {
    const settings = getWebSettings()
    if (process.env.NODE_ENV === "production" && !process.env.API_URL) {
      console.warn(`API_URL is not set. Looking for the API at ${settings.API_URL}.`)
    }
  } catch (error) {
    // Next would log a thrown error and then answer every request with a 500. Stopping instead lets
    // whatever started the server see that it failed, and why.
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
