import type { Instrumentation } from "next"

/** Called by Next when a server starts. The work is Node-only, hence the separate module. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { prepareServer } = await import("./lib/server/start")
    prepareServer()
  }
}

/** Called by Next for every error while it renders a page. The page shows the same digest. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { logPageError } = await import("./lib/server/log")
    logPageError(error, { path: request.path, route: context.routePath })
  }
}
