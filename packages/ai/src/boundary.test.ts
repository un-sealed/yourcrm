import { describe, expect, test } from "bun:test"
import { AI_BOUNDARY_VERSION } from "./index"

describe("ai/boundary", () => {
  test("boundary version is 2 — errors carry a detail, assistant turns their reasoning", () => {
    expect(AI_BOUNDARY_VERSION).toBe(2)
  })
})
