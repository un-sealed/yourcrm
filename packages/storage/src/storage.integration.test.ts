import { afterAll, describe, expect, test } from "bun:test"
import { StorageService } from "./storage"

/**
 * Against a real storage server, because the promises of this package are kept
 * by the other side: does it refuse another size, another type, an old link?
 *
 *   TEST_STORAGE_URL=http://<access key>:<secret key>@127.0.0.1:9000/<bucket> bun test
 *
 * The bucket must exist. What the test stores it removes again.
 */
const target = process.env.TEST_STORAGE_URL ? new URL(process.env.TEST_STORAGE_URL) : null

describe.if(target !== null)("storage server", () => {
  const url = target ?? new URL("http://unused.invalid/unused")
  const service = new StorageService({
    endpoint: url.origin,
    region: "us-east-1",
    bucket: url.pathname.slice(1),
    accessKey: decodeURIComponent(url.username),
    secretKey: decodeURIComponent(url.password),
    forcePathStyle: true,
  })
  const storage = service.forWorkspace(crypto.randomUUID())
  const body = new TextEncoder().encode("hello world!")
  const contentType = "application/pdf"
  const upload = (key: string, expiresInSeconds = 60) =>
    storage.signUpload({ key, contentType, sizeBytes: body.length, expiresInSeconds })
  const keys: string[] = []
  const newKey = (name: string) => {
    const key = storage.createKey(name)
    keys.push(key)
    return key
  }

  afterAll(async () => {
    await Promise.all(keys.map((key) => storage.remove(key)))
    service.close()
  })

  test("the bucket answers", async () => {
    expect(await service.healthcheck()).toEqual({ ok: true, bucket: service.bucket })
  })

  test("takes exactly the announced file and gives it back under its own name", async () => {
    const key = newKey("報告.pdf")
    expect(await storage.head(key)).toBeNull()
    expect(await storage.get(key)).toBeNull()

    const link = await upload(key)
    const sent = await fetch(link.url, { method: link.method, headers: link.headers, body })
    expect(sent.status).toBe(200)
    expect(await storage.head(key)).toEqual({ sizeBytes: body.length, contentType })
    expect(await storage.get(key)).toEqual(body)

    const open = await storage.signDownload({
      key,
      fileName: '報告 "Q3"\r\nX-Evil: 1.pdf',
      contentType: "application/octet-stream",
      disposition: "attachment",
      expiresInSeconds: 60,
    })
    const got = await fetch(open.url)
    expect(got.status).toBe(200)
    expect(got.headers.get("x-evil")).toBeNull()
    expect(got.headers.get("content-type")).toBe("application/octet-stream")
    expect(got.headers.get("content-disposition")).toStartWith("attachment; filename=")
    expect(got.headers.get("content-disposition")).toContain("%E5%A0%B1%E5%91%8A%20%22Q3%22")
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(body)
  })

  test("refuses another size and another type than the link was made for", async () => {
    const key = newKey("offer.pdf")
    const link = await upload(key)
    const bigger = await fetch(link.url, {
      method: "PUT",
      headers: link.headers,
      body: new Uint8Array(body.length + 1),
    })
    const page = await fetch(link.url, {
      method: "PUT",
      headers: { "content-type": "text/html" },
      body,
    })
    expect([bigger.status, page.status]).toEqual([403, 403])
    expect(await storage.head(key)).toBeNull()
  })

  test("refuses a link that ran out, and one bent to another file", async () => {
    const key = newKey("offer.pdf")
    const old = await upload(key, 1)
    const bent = (await upload(key)).url.replace(key, newKey("other.pdf"))
    await Bun.sleep(2_100)
    for (const link of [old.url, bent]) {
      const sent = await fetch(link, { method: "PUT", headers: old.headers, body })
      expect(sent.status).toBe(403)
    }
  })

  test("stores and removes files itself, also twice", async () => {
    const key = newKey("mail.txt")
    await storage.put({ key, body, contentType: "text/plain" })
    expect(await storage.head(key)).toEqual({ sizeBytes: body.length, contentType: "text/plain" })
    await storage.remove(key)
    await storage.remove(key)
    expect(await storage.head(key)).toBeNull()
  })
})
