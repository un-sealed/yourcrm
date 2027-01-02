import type { RunningWorker } from "./worker"

/**
 * `GET /health` for Docker and monitoring: 200 while this process takes jobs,
 * 503 when it has lost Redis or is stopping. It listens on all addresses,
 * because a container is checked from outside, and tells nothing worth hiding.
 */
export function startHealthServer(port: number, worker: RunningWorker, isStopping: () => boolean) {
  return Bun.serve({
    port,
    fetch(request) {
      if (new URL(request.url).pathname !== "/health") {
        return Response.json({ status: "not_found" }, { status: 404 })
      }
      const status = isStopping() ? "shutting_down" : worker.isHealthy() ? "ok" : "unavailable"
      return Response.json(
        { status, activeJobs: worker.activeJobs, time: new Date().toISOString() },
        { status: status === "ok" ? 200 : 503 },
      )
    },
  })
}
