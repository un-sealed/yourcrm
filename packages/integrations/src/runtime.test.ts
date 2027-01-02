import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { isProductionRuntime } from "./runtime"

describe("integrations/runtime", () => {
  test("only NODE_ENV=production is production", () => {
    expect(isProductionRuntime({ NODE_ENV: "production" })).toBe(true)
    expect(isProductionRuntime({ NODE_ENV: "development" })).toBe(false)
    expect(isProductionRuntime({ NODE_ENV: "test" })).toBe(false)
    expect(isProductionRuntime({})).toBe(false)
  })

  test("a bundle asks the server it runs on, not the machine it was built on", async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "runtime.ts")],
      target: "bun",
    })
    const source = await built.outputs[0]?.text()
    expect(source).toContain('env.NODE_ENV === "production"')
  })
})
