import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { startHealthServer } from "./health"

describe("GET /health", () => {
  let isHealthy = true
  let isStopping = false
  const worker = { activeJobs: 2, isHealthy: () => isHealthy, close: async () => {} }
  const server = startHealthServer(0, worker, () => isStopping)
  const get = async (path = "/health") => {
    const response = await fetch(`http://127.0.0.1:${server.port}${path}`)
    return { status: response.status, body: await response.json() }
  }

  afterEach(() => {
    isHealthy = true
    isStopping = false
  })
  afterAll(() => server.stop(true))

  test("is 200 while jobs are taken", async () => {
    expect(await get()).toMatchObject({ status: 200, body: { status: "ok", activeJobs: 2 } })
  })

  test("is 503 without Redis", async () => {
    isHealthy = false
    expect(await get()).toMatchObject({ status: 503, body: { status: "unavailable" } })
  })

  test("is 503 from the stop signal on, although jobs are still being finished", async () => {
    isStopping = true
    expect(await get()).toMatchObject({ status: 503, body: { status: "shutting_down" } })
  })

  test("is the only thing it answers", async () => {
    expect((await get("/metrics")).status).toBe(404)
  })
})
