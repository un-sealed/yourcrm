import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { Glob } from "bun"

const root = join(import.meta.dir, "../../..")

/**
 * Tests that need a live service switch on with a `TEST_*` variable. Turbo
 * hides every variable turbo.json does not list, so without the entry
 * `bun run test` skips those tests and still reports success.
 */
describe("testing/integration switches", () => {
  test("turbo passes every TEST_* variable on to the tests", async () => {
    const turbo = (await Bun.file(join(root, "turbo.json")).json()) as {
      tasks: { test: { env?: string[] } }
    }
    const passedOn = (turbo.tasks.test.env ?? []).map((pattern) => new Glob(pattern))

    const switches = new Set<string>()
    for (const file of new Glob("{apps,packages}/*/src/**/*.ts").scanSync(root)) {
      const source = await Bun.file(join(root, file)).text()
      for (const match of source.matchAll(/process\.env\.(TEST_\w+)/g)) switches.add(match[1]!)
    }

    expect([...switches]).toContain("TEST_REDIS_URL")
    expect([...switches].filter((name) => !passedOn.some((glob) => glob.match(name)))).toEqual([])
  })
})
