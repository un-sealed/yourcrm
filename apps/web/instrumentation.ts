/** Called by Next when a server starts. The work is Node-only, hence the separate module. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { prepareServer } = await import("./lib/server/start")
    prepareServer()
  }
}
