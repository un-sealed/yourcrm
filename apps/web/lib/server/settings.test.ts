import { describe, expect, test } from "bun:test"
import { parseWebSettings, storageOrigin } from "./settings"

describe("web/server settings", () => {
  test("works with no configuration at all, for local development", () => {
    const settings = parseWebSettings({})
    expect(settings.API_URL).toBe("http://localhost:4000")
    expect(settings.APP_URL).toBe("http://localhost:3000")
    expect(settings.TRUSTED_PROXY_HOPS).toBe(0)
    expect(storageOrigin(settings)).toBe("http://localhost:9000")
  })

  test("keeps only the origin, so a trailing slash or path cannot break requests", () => {
    const settings = parseWebSettings({
      API_URL: "http://api:4000/",
      APP_URL: "https://crm.example.com/app",
    })
    expect(settings.API_URL).toBe("http://api:4000")
    expect(settings.APP_URL).toBe("https://crm.example.com")
  })

  test("treats blank values as unset, the way compose files pass them", () => {
    const settings = parseWebSettings({ STORAGE_PUBLIC_ENDPOINT: "", TRUSTED_PROXY_HOPS: " " })
    expect(settings.STORAGE_PUBLIC_ENDPOINT).toBeUndefined()
    expect(settings.TRUSTED_PROXY_HOPS).toBe(0)
  })

  test("names every unusable setting at once", () => {
    const broken = { API_URL: "api:4000", APP_URL: "javascript:alert(1)", TRUSTED_PROXY_HOPS: "-1" }
    expect(() => parseWebSettings(broken)).toThrow(/API_URL.*APP_URL.*TRUSTED_PROXY_HOPS/)
  })

  test("prefers the storage address browsers can reach", () => {
    const settings = parseWebSettings({
      STORAGE_ENDPOINT: "http://minio:9000",
      STORAGE_PUBLIC_ENDPOINT: "https://files.example.com",
    })
    expect(storageOrigin(settings)).toBe("https://files.example.com")
  })

  test("uses the bucket's own host where buckets have one", () => {
    const settings = parseWebSettings({
      STORAGE_ENDPOINT: "https://s3.eu-central-1.amazonaws.com",
      STORAGE_BUCKET: "crm-files",
      STORAGE_FORCE_PATH_STYLE: "false",
    })
    expect(storageOrigin(settings)).toBe("https://crm-files.s3.eu-central-1.amazonaws.com")
  })
})
