import { afterEach, describe, expect, test } from "bun:test"
import { initObservability } from "@unsealed-crm/observability"
import { closeRedis, connectRedis } from "./redis"

describe("api/lib/redis", () => {
  afterEach(async () => {
    await closeRedis()
    initObservability({ service: "api-test" })
  })

  test("says why Redis cannot be used: a wrong password is not an outage", async () => {
    const lines: string[] = []
    initObservability({ service: "api-test", write: (line) => void lines.push(line) })
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        // Redis' own answer to every command until the password is right.
        data: (socket) => void socket.write("-WRONGPASS invalid username-password pair\r\n"),
      },
    })
    try {
      await connectRedis(`redis://:not-the-password@127.0.0.1:${server.port}`)
      for (let i = 0; i < 50 && lines.length === 0; i += 1) await Bun.sleep(10)
    } finally {
      server.stop(true)
    }
    const [line = "{}"] = lines
    expect(JSON.parse(line)).toMatchObject({ level: "warn", msg: "redis_unavailable" })
    expect(line).toContain("WRONGPASS")
    expect(line).not.toContain("not-the-password")
  })
})
