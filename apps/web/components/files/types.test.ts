import { describe, expect, test } from "bun:test"
import { attachment, formatBytes } from "./types"

describe("web/file types", () => {
  test("sizes round up, so that a file just over the limit never looks like it fits", () => {
    expect(formatBytes(0)).toBe("0 bytes")
    expect(formatBytes(1)).toBe("1 byte")
    expect(formatBytes(1_536)).toBe("1.5 KB")
    expect(formatBytes(25 * 1024 * 1024)).toBe("25 MB")
    expect(formatBytes(25 * 1024 * 1024 + 1)).toBe("25.1 MB")
    expect(formatBytes(10 * 1024 ** 3)).toBe("10 GB")
  })

  test("names and links what a file hangs on", () => {
    expect(attachment({ attachedTo: { type: "ticket", id: "t1", name: "Broken door" } })).toEqual({
      kind: "Ticket",
      name: "Broken door",
      href: "/app/tickets/t1",
    })
    expect(attachment({ attachedTo: { type: "email", id: "thread", name: "" } })).toEqual({
      kind: "Email",
      name: "Email without a name",
      href: "/app/email/thread",
    })
    expect(attachment({ attachedTo: null })).toBeNull()
  })
})
