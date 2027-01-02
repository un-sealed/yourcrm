import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { neededServices, whatIsMissing } from "./dev-check"

describe("dev check", () => {
  let listener: Bun.TCPSocketListener<undefined>

  beforeAll(() => {
    listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
  })
  afterAll(() => listener.stop(true))

  test("reads host and port from the addresses, with the usual port where none is given", () => {
    expect(
      neededServices({
        DATABASE_URL: "postgres://crm:secret@localhost:5442/crm",
        REDIS_URL: "redis://[::1]",
        STORAGE_ENDPOINT: "https://files.example.com",
      }).map(({ name, host, port }) => `${name} ${host} ${port}`),
    ).toEqual(["Postgres localhost 5442", "Redis ::1 6379", "File storage files.example.com 443"])
  })

  test("names everything that does not answer, its variable and the way out", async () => {
    // Port 1 is never used. What does answer is not mentioned.
    const missing = await whatIsMissing(() => ({
      DATABASE_URL: "postgres://crm:secret@127.0.0.1:1/crm",
      REDIS_URL: `redis://127.0.0.1:${listener.port}`,
      STORAGE_ENDPOINT: "http://127.0.0.1:1",
    }))
    expect(missing).toContain("Postgres: 127.0.0.1:1 (DATABASE_URL)")
    expect(missing).toContain("File storage: 127.0.0.1:1 (STORAGE_ENDPOINT)")
    expect(missing).toContain("docker compose up -d")
    expect(missing).not.toContain("Redis")
    expect(missing).not.toContain("secret")
  })

  test("a wrong value is reported before anything is contacted", async () => {
    const missing = await whatIsMissing(() => {
      throw new Error("Invalid environment configuration:\n- API_PORT: expected number")
    })
    expect(missing).toContain("API_PORT")
  })
})
