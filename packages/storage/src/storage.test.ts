import { describe, expect, test } from "bun:test"
import { StorageKeyError } from "./keys"
import { StorageService, StorageUnavailableError, type StorageConfig } from "./storage"

const config: StorageConfig = {
  endpoint: "http://storage.internal:9000",
  region: "us-east-1",
  bucket: "files",
  accessKey: "test",
  secretKey: "test-secret",
  forcePathStyle: true,
}

/** A storage server that answers every request the same way. */
async function withServer(
  answer: (req: Request) => Response | Promise<Response>,
  run: (storage: StorageService) => Promise<void>,
) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer })
  try {
    await run(new StorageService({ ...config, endpoint: `http://127.0.0.1:${server.port}` }))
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

describe("links", () => {
  const upload = { contentType: "application/pdf", sizeBytes: 12, expiresInSeconds: 600 }
  const download = {
    fileName: "offer.pdf",
    contentType: "application/pdf",
    disposition: "attachment" as const,
    expiresInSeconds: 60,
  }

  test("an upload link is bound to the size and type, and to nothing the browser cannot send", async () => {
    const mine = new StorageService(config).forWorkspace("ws-1")
    const signed = await mine.signUpload({ key: "ws-1/abc/offer.pdf", ...upload })
    const url = new URL(signed.url)
    expect(signed.method).toBe("PUT")
    expect(signed.headers).toEqual({ "content-type": "application/pdf" })
    expect(signed.expiresAt.getTime()).toBeGreaterThan(Date.now() + 590_000)
    expect(url.pathname).toBe("/files/ws-1/abc/offer.pdf")
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host")
    expect(url.searchParams.get("X-Amz-Expires")).toBe("600")
    // The SDK's default: the checksum of an empty file, which no real upload has.
    expect(url.search).not.toContain("checksum")
  })

  test("a download link carries the name and the type it will be opened with", async () => {
    const mine = new StorageService(config).forWorkspace("ws-1")
    const signed = await mine.signDownload({ key: "ws-1/abc/offer.pdf", ...download })
    const query = new URL(signed.url).searchParams
    expect(query.get("response-content-type")).toBe("application/pdf")
    expect(query.get("response-content-disposition")).toStartWith(
      'attachment; filename="offer.pdf"',
    )
    expect(query.get("X-Amz-Expires")).toBe("60")
  })

  test("links point to the address browsers use, also with a host name per bucket", async () => {
    const publicEndpoint = "https://files.example.com"
    const key = "ws-1/abc/offer.pdf"
    const byPath = new StorageService({ ...config, publicEndpoint }).forWorkspace("ws-1")
    const byHost = new StorageService({
      ...config,
      publicEndpoint,
      forcePathStyle: false,
    }).forWorkspace("ws-1")
    for (const [storage, start] of [
      [byPath, `${publicEndpoint}/files/${key}?`],
      [byHost, `https://files.files.example.com/${key}?`],
    ] as const) {
      expect((await storage.signUpload({ key, ...upload })).url).toStartWith(start)
      expect((await storage.signDownload({ key, ...download })).url).toStartWith(start)
    }
  })

  test.each(["ws-2/abc/offer.pdf", "ws-1/../ws-2/abc/offer.pdf", "ws-10/a", "", "ws-1"])(
    "refuses to touch %j for another workspace, without asking the server",
    async (key) => {
      let asked = 0
      await withServer(
        () => {
          asked += 1
          return new Response(null)
        },
        async (service) => {
          const mine = service.forWorkspace("ws-1")
          expect(mine.owns(key)).toBe(false)
          for (const attempt of [
            () => mine.signUpload({ key, ...upload }),
            () => mine.signDownload({ key, ...download }),
            () => mine.head(key),
            () => mine.get(key),
            () => mine.put({ key, body: new Uint8Array(1), contentType: "text/plain" }),
            () => mine.remove(key),
          ]) {
            await expect(attempt()).rejects.toBeInstanceOf(StorageKeyError)
          }
        },
      )
      expect(asked).toBe(0)
    },
  )
})

describe("a stored file", () => {
  const key = "ws-1/abc/offer.pdf"

  test("the server asks its own address, whatever browsers use", async () => {
    await withServer(
      () => new Response(null, { headers: { "content-length": "7", "content-type": "text/csv" } }),
      async (service) => {
        const storage = new StorageService({
          ...config,
          endpoint: service.endpoint,
          publicEndpoint: "https://files.example.com",
        }).forWorkspace("ws-1")
        expect(await storage.head(key)).toEqual({ sizeBytes: 7, contentType: "text/csv" })
      },
    )
  })

  test("missing is an answer, broken is an error", async () => {
    await withServer(
      () => new Response(null, { status: 404 }),
      async (service) => {
        const storage = service.forWorkspace("ws-1")
        expect(await storage.head(key)).toBeNull()
        expect(await storage.get(key)).toBeNull()
        await storage.remove(key)
      },
    )
    await withServer(
      () => new Response(null, { status: 403 }),
      async (service) => {
        const storage = service.forWorkspace("ws-1")
        await expect(storage.head(key)).rejects.toBeInstanceOf(StorageUnavailableError)
        await expect(storage.get(key)).rejects.toBeInstanceOf(StorageUnavailableError)
        await expect(storage.remove(key)).rejects.toBeInstanceOf(StorageUnavailableError)
      },
    )
  })
})
