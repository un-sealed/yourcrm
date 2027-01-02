import { describe, expect, test } from "bun:test"
import { createStorageKey, isWorkspaceKey, keySafeName } from "./keys"

const MINE = "3f0c2b7e-3b1d-4a52-9f5e-1f2f6f7a8b90"
const OTHER = "3f0c2b7e-3b1d-4a52-9f5e-1f2f6f7a8b91"

describe("createStorageKey", () => {
  test("starts with the workspace and never repeats", () => {
    const key = createStorageKey(MINE, "offer.pdf")
    expect(key).toMatch(new RegExp(`^${MINE}/[0-9a-f-]{36}/offer\\.pdf$`))
    expect(createStorageKey(MINE, "offer.pdf")).not.toBe(key)
  })

  test.each(["..", "../../etc/passwd", "a/../../b.pdf", ".", "", "///", "\u0000", "%2e%2e%2f"])(
    "a hostile name cannot leave the workspace: %j",
    (name) => {
      const key = createStorageKey(MINE, name)
      expect(isWorkspaceKey(MINE, key)).toBe(true)
      expect(key.split("/")).toHaveLength(3)
      expect(new URL(`https://files.example/${key}`).pathname).toBe(`/${key}`)
    },
  )

  test("refuses a workspace id that could not be told apart in a key", () => {
    expect(() => createStorageKey("", "a.pdf")).toThrow()
    expect(() => createStorageKey("a/b", "a.pdf")).toThrow()
  })
})

describe("isWorkspaceKey", () => {
  test("accepts only the workspace's own part of the bucket", () => {
    expect(isWorkspaceKey(MINE, `${MINE}/abc/offer.pdf`)).toBe(true)
    expect(isWorkspaceKey(MINE, `${OTHER}/abc/offer.pdf`)).toBe(false)
    expect(isWorkspaceKey("ws-1", "ws-10/abc/offer.pdf")).toBe(false)
  })

  test.each([
    "",
    MINE,
    `${MINE}/`,
    `/${MINE}/abc/offer.pdf`,
    `${MINE}//offer.pdf`,
    `${MINE}/../${OTHER}/offer.pdf`,
    `${MINE}/./offer.pdf`,
    `${MINE}/...`,
    `${MINE}/%2e%2e/${OTHER}/offer.pdf`,
    `${MINE}/abc\\..\\offer.pdf`,
    `${MINE}/abc/offer.pdf?versionId=1`,
    `${MINE}/abc/of\nfer.pdf`,
    `s3://bucket/${MINE}/offer.pdf`,
  ])("refuses %j", (key) => {
    expect(isWorkspaceKey(MINE, key)).toBe(false)
  })
})

describe("keySafeName", () => {
  test.each([
    ["offer.pdf", "offer.pdf"],
    ['Q3 "final" offer.pdf', "Q3_final_offer.pdf"],
    ["Übersicht für Zoë.docx", "Ubersicht_fur_Zoe.docx"],
    ["報告書.xlsx", "file.xlsx"],
    ["archive.tar.gz", "archive_tar.gz"],
    [".htaccess", "htaccess"],
    ["line\r\nbreak.txt", "line_break.txt"],
    ["no extension", "no_extension"],
    ["trailing dot.", "trailing_dot"],
  ])("%j becomes %j", (name, safe) => {
    expect(keySafeName(name)).toBe(safe)
  })

  test("stays short", () => {
    expect(keySafeName(`${"a".repeat(300)}.${"b".repeat(300)}`).length).toBeLessThan(100)
  })
})
