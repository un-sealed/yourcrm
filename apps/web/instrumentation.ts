/** Runs once when the web server starts, before the first request. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { recordPeerAddresses } = await import("./lib/server/client-address")
  const { getWebSettings } = await import("./lib/server/settings")

  recordPeerAddresses()
  // Refuse to start on an unusable address instead of failing on every request.
  const settings = getWebSettings()
  if (process.env.NODE_ENV === "production" && !process.env.API_URL) {
    console.warn(`API_URL is not set. Looking for the API at ${settings.API_URL}.`)
  }
}
