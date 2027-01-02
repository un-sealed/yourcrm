import { closeDb } from "@unsealed-crm/database"
import {
  createMigratedDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "@unsealed-crm/database/src/integration/scratch-database"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { signIn, type Client, type LiveConnection } from "./client"
import { seed, startApi, type ServerProcess } from "./processes"

/**
 * Whoever loses access stops hearing at once, also when another API process
 * holds their connection than the one that ended the access. On a real Postgres
 * and a real Redis, see `background-work.integration.test.ts` for how to run it.
 */
const TEST_REDIS_URL = process.env.TEST_REDIS_URL

const TIMEOUT_MS = 30_000
/** Far below the quarter of an hour after which every connection ends anyway. */
const AT_ONCE_MS = 2_000

describe.skipIf(!TEST_DATABASE_URL || !TEST_REDIS_URL)("live connections", () => {
  let database: ScratchDatabase
  let apis: [ServerProcess, ServerProcess]
  let admin: Client
  let sales: Client

  const endingOf = (connection: LiveConnection, within = AT_ONCE_MS) =>
    Promise.race([connection.closed, Bun.sleep(within).then(() => "still open" as const)])
  const expectRefused = (person: Client, api: ServerProcess) =>
    expect(person.listen(api)).rejects.toThrow("no live connection")

  beforeAll(async () => {
    database = await createMigratedDatabase()
    await seed(database.url)
    const env = {
      DATABASE_URL: database.url,
      REDIS_URL: TEST_REDIS_URL!,
      TEST_WEBHOOK_RECEIVER_URL: "http://127.0.0.1:9",
    }
    apis = await Promise.all([startApi(env), startApi(env)])
    admin = await signIn(apis[0], "admin@unsealed.local")
    sales = await signIn(apis[0], "sales@unsealed.local")
  }, TIMEOUT_MS)

  afterAll(async () => {
    await Promise.all((apis ?? []).map((api) => api.stop()))
    await closeDb()
    await database?.drop()
  }, TIMEOUT_MS)

  test(
    "signing out the other devices disconnects them, and this one connects again",
    async () => {
      const phone = await signIn(apis[0], "sales@unsealed.local")
      const [here, there, colleague] = await Promise.all([
        sales.listen(apis[1]),
        phone.listen(apis[1]),
        admin.listen(apis[1]),
      ])

      await sales.post(apis[0], "/auth/sessions/sign-out-others")
      expect(await Promise.all([endingOf(here), endingOf(there)])).toEqual([4000, 4000])
      await expectRefused(phone, apis[1])
      const again = await sales.listen(apis[1])

      expect(await Promise.all([endingOf(again, 300), endingOf(colleague, 300)])).toEqual([
        "still open",
        "still open",
      ])
      again.close()
      colleague.close()
    },
    TIMEOUT_MS,
  )

  test(
    "signing out ends the connections of that session",
    async () => {
      const phone = await signIn(apis[0], "sales@unsealed.local")
      const connection = await phone.listen(apis[1])
      await phone.post(apis[0], "/auth/logout")
      expect(await endingOf(connection)).toBe(4000)
      await expectRefused(phone, apis[1])
    },
    TIMEOUT_MS,
  )

  test(
    "a removed member is disconnected everywhere and stays out, and nobody else is",
    async () => {
      const [onOne, onTwo, colleague] = await Promise.all([
        sales.listen(apis[0]),
        sales.listen(apis[1]),
        admin.listen(apis[1]),
      ])
      const members = await admin.get<{ id: string; userId: string }[]>(
        apis[0],
        "/settings/members",
      )
      const membership = members.find((member) => member.userId === sales.userId)

      await admin.post(apis[0], `/settings/members/${membership?.id}/deactivate`)
      expect(await Promise.all([endingOf(onOne), endingOf(onTwo)])).toEqual([4000, 4000])
      await expectRefused(sales, apis[0])
      await expectRefused(sales, apis[1])
      expect(await endingOf(colleague, 300)).toBe("still open")
      colleague.close()
    },
    TIMEOUT_MS,
  )
})
