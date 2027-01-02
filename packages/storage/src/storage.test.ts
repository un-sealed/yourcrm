import { describe, expect, test } from "bun:test"
import { StorageService } from "./storage"

/** A storage server that answers every request the same way. */
async function withServer(
  answer: (req: Request) => Response | Promise<Response>,
  run: (storage: StorageService) => Promise<void>,
) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer })
  try {
    await run(
      new StorageService({
        endpoint: `http://127.0.0.1:${server.port}`,
        region: "us-east-1",
        bucket: "files",
        accessKey: "test",
        secretKey: "test-secret",
        forcePathStyle: true,
      }),
    )
  } finally {
    await server.stop(true)
  }
}

describe("storage healthcheck", () => {
  test("asks the server for the bucket", async () => {
    const seen: string[] = []
    await withServer(
      (req) => {
        seen.push(`${req.method} ${new URL(req.url).pathname.replace(/\/$/, "")}`)
        return new Response(null)
      },
      async (storage) => {
        expect(await storage.healthcheck()).toEqual({ ok: true, bucket: "files" })
      },
    )
    expect(seen).toEqual(["HEAD /files"])
  })

  test.each([
    ["a bucket that does not exist", 404],
    ["a wrong key", 403],
  ])("fails for %s", async (_name, status) => {
    await withServer(
      () => new Response(null, { status }),
      async (storage) => {
        await expect(storage.healthcheck()).rejects.toThrow()
      },
    )
  })

  test("gives up on a server that does not answer", async () => {
    await withServer(
      () => new Promise<Response>(() => {}),
      async (storage) => {
        const start = Date.now()
        await expect(storage.healthcheck(100)).rejects.toThrow()
        expect(Date.now() - start).toBeLessThan(1_500)
      },
    )
  })
})
