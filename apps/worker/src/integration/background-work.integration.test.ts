import {
  signWebhookDelivery,
  WEBHOOK_ATTEMPT_HEADER,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from "@unsealed-crm/crm/src/api-webhooks"
import {
  closeDb,
  eventOutbox,
  getDb,
  notifications,
  tasks,
  webhookDeliveries,
  workflowRuns,
  workflowRunSteps,
} from "@unsealed-crm/database"
import {
  createMigratedDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "@unsealed-crm/database/src/integration/scratch-database"
import { closeAllRedis, createRedis } from "@unsealed-crm/runtime"
import {
  automationReconcileJob,
  QueueNames,
  webhookDeliverJob,
  webhookReconcileJob,
} from "@unsealed-crm/workflows"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Queue } from "bullmq"
import { signIn, type Client } from "./client"
import { eventually } from "./eventually"
import {
  freePort,
  seed,
  startApi,
  startWorkerProcess,
  type ServerEnv,
  type ServerProcess,
} from "./processes"
import { startWebhookReceiver, type WebhookReceiver } from "./receiver"
import { startRedisProxy, type RedisProxy } from "./redis-proxy"

/**
 * The promises background work makes, with the API and the worker as separate
 * processes on a real Postgres and a real Redis: nothing runs twice, and
 * nothing is lost when Redis or a worker goes away.
 *
 *   TEST_DATABASE_URL=postgres://... TEST_REDIS_URL=redis://127.0.0.1:6379/15 \
 *     bun run test:integration
 *
 * It creates its own Postgres database and drops it. In Redis it removes the
 * jobs of all queues, so give it a database of its own there.
 */
const TEST_REDIS_URL = process.env.TEST_REDIS_URL

/** Longer than anything here takes, also on a busy CI machine. */
const TIMEOUT_MS = 90_000

describe.skipIf(!TEST_DATABASE_URL || !TEST_REDIS_URL)("background work", () => {
  let database: ScratchDatabase
  let redis: RedisProxy
  let receiver: WebhookReceiver
  let env: ServerEnv
  let apis: [ServerProcess, ServerProcess]
  const workers = new Set<ServerProcess>()
  let admin: Client
  let sales: Client
  let workflow: { id: string }
  let webhook: { signingSecret: string }

  const startWorker = async () => {
    const worker = await startWorkerProcess(env)
    workers.add(worker)
    return worker
  }
  const stopWorker = (worker: ServerProcess, signal?: NodeJS.Signals) => {
    workers.delete(worker)
    return worker.stop(signal)
  }

  const createPerson = (firstName: string, api = apis[0]) =>
    admin.post<{ id: string }>(api, "/people", { firstName })

  // What came out of it. The names are unique, so they tell who it was for.
  const tasksFor = async (firstName: string) =>
    (await getDb().select().from(tasks)).filter((task) => task.title === `Call ${firstName}`)
  const runsFor = async (personId: string) =>
    (await getDb().select().from(workflowRuns)).filter((run) => run.entityId === personId)
  const deliveriesFor = async (personId: string) =>
    (await getDb().select().from(webhookDeliveries)).filter((row) => row.body.includes(personId))
  const receivedFor = (personId: string) =>
    receiver.received.filter((request) => request.body.includes(personId))

  /** What the reconcilers look at, without waiting for the minutes to pass. */
  const letTimePass = async () => {
    const updatedAt = new Date(Date.now() - 10 * 60_000)
    await getDb().update(workflowRuns).set({ updatedAt })
    await getDb().update(webhookDeliveries).set({ updatedAt })
  }
  const reconcile = async () => {
    const queue = new Queue(QueueNames.Maintenance, { connection: { url: TEST_REDIS_URL! } })
    await queue.add(automationReconcileJob.name, {})
    await queue.add(webhookReconcileJob.name, {})
    await queue.close()
  }

  const forgetJobs = async () => {
    const connection = createRedis("worker", TEST_REDIS_URL)
    const keys = await connection.keys("bull:unsealed-crm-*")
    if (keys.length > 0) await connection.del(...keys)
  }

  beforeAll(async () => {
    database = await createMigratedDatabase()
    await seed(database.url)
    await closeDb()
    getDb(database.url)
    await forgetJobs()

    redis = await startRedisProxy(TEST_REDIS_URL!, freePort())
    receiver = startWebhookReceiver(freePort())
    env = {
      DATABASE_URL: database.url,
      REDIS_URL: redis.url,
      TEST_WEBHOOK_RECEIVER_URL: receiver.url,
    }
    apis = await Promise.all([startApi(env), startApi(env)])
    await Promise.all([startWorker(), startWorker()])

    admin = await signIn(apis[0], "admin@unsealed.local")
    sales = await signIn(apis[0], "sales@unsealed.local")
    workflow = await admin.post(apis[0], "/automation", {
      name: "Welcome",
      triggerEvent: "person.created",
      actions: [
        { type: "create_task", title: "Call {{firstName}}" },
        { type: "notify", userId: sales.userId, title: "{{firstName}} is new" },
      ],
    })
    await admin.post(apis[0], `/automation/${workflow.id}/enable`)
    webhook = await admin.post(apis[0], "/api-webhooks/subscriptions", {
      name: "Their server",
      targetUrl: "https://hooks.example.com/people",
      eventNames: ["person.created"],
    })
  }, TIMEOUT_MS)

  afterAll(async () => {
    await Promise.all([...workers, ...(apis ?? [])].map((server) => server.stop()))
    await receiver?.stop()
    await redis?.cut()
    await forgetJobs()
    await closeAllRedis()
    await closeDb()
    await database?.drop()
  }, TIMEOUT_MS)

  test(
    "two API processes and two workers do everything once, and tell only who it concerns",
    async () => {
      const [forSales, forAdmin] = await Promise.all([sales.listen(apis[1]), admin.listen(apis[1])])
      const names = Array.from({ length: 10 }, (_, index) => `Person${index}`)
      const people = await Promise.all(
        names.map((name, index) => createPerson(name, apis[index % 2])),
      )

      await eventually(async () => {
        for (const [index, person] of people.entries()) {
          expect(await runsFor(person.id)).toMatchObject([{ status: "succeeded", attempts: 1 }])
          expect(await deliveriesFor(person.id)).toMatchObject([
            { status: "succeeded", attemptCount: 1 },
          ])
          expect(await tasksFor(names[index]!)).toHaveLength(1)
        }
        expect(forSales.messages).toHaveLength(people.length)
      })
      // Long enough for a second time to show up.
      await Bun.sleep(500)
      for (const [index, person] of people.entries()) {
        expect(await tasksFor(names[index]!)).toHaveLength(1)
        expect(receivedFor(person.id)).toHaveLength(1)
      }

      const told = forSales.messages.map((message) => (message.after as { title: string }).title)
      expect(told.sort()).toEqual(names.map((name) => `${name} is new`))
      // Nothing reached the other one, although that connection works as well.
      expect(forAdmin.messages).toEqual([])
      await admin.post(apis[0], "/notifications/read-all")
      await eventually(() =>
        expect(forAdmin.messages).toMatchObject([{ type: "notification.all_read" }]),
      )
      expect(forSales.messages).toHaveLength(people.length)
      forSales.close()
      forAdmin.close()
    },
    TIMEOUT_MS,
  )

  test(
    "a workflow does not tell somebody what they have switched off",
    async () => {
      const hear = (isOn: boolean) =>
        sales.put(apis[0], "/notifications/preferences", {
          categories: { automation: { in_app: isOn } },
        })
      const told = async (firstName: string) =>
        (await getDb().select().from(notifications)).filter(
          (notification) => notification.title === `${firstName} is new`,
        )
      await hear(false)
      const quiet = await createPerson("Quiet")
      await eventually(async () =>
        expect(await runsFor(quiet.id)).toMatchObject([{ status: "succeeded" }]),
      )
      expect(await tasksFor("Quiet")).toHaveLength(1)
      expect(await told("Quiet")).toEqual([])

      await hear(true)
      await createPerson("Loud")
      await eventually(async () =>
        expect(await told("Loud")).toMatchObject([{ userId: sales.userId }]),
      )
    },
    TIMEOUT_MS,
  )

  test("another website cannot listen in with somebody's cookie", async () => {
    await expect(sales.listen(apis[0], "https://evil.example")).rejects.toThrow(
      "no live connection",
    )
  })

  test(
    "a webhook is signed with the secret the customer was shown",
    async () => {
      const person = await createPerson("Signed")
      const [request] = await eventually(() => {
        expect(receivedFor(person.id)).toHaveLength(1)
        return receivedFor(person.id)
      })
      expect(request!.headers.get(WEBHOOK_SIGNATURE_HEADER)).toBe(
        signWebhookDelivery({
          secret: webhook.signingSecret,
          body: request!.body,
          timestamp: Number(request!.headers.get(WEBHOOK_TIMESTAMP_HEADER)),
        }),
      )
    },
    TIMEOUT_MS,
  )

  test.each([
    ["a picture", () => new Response(new Uint8Array([71, 73, 70, 56, 0, 1, 0]))],
    ["an emoji where we stop reading", () => new Response(`${"a".repeat(511)}😀`)],
  ] as const)(
    "a server that answers with %s has accepted the webhook",
    async (_answer, respond) => {
      // Postgres refuses to store such an answer as it is.
      receiver.answer(respond)
      try {
        const person = await createPerson("Accepted")
        await eventually(async () =>
          expect(await deliveriesFor(person.id)).toMatchObject([
            { status: "succeeded", attemptCount: 1, lastStatusCode: 200 },
          ]),
        )
      } finally {
        receiver.answer()
      }
    },
    TIMEOUT_MS,
  )

  test(
    "a step the database refuses is explained in words",
    async () => {
      const { id } = await admin.post<{ id: string }>(apis[0], "/automation", {
        name: "Unknown owner",
        triggerEvent: "company.created",
        actions: [{ type: "update_field", field: "ownerId", value: "nobody" }],
      })
      await admin.post(apis[0], `/automation/${id}/enable`)
      const company = await admin.post<{ id: string }>(apis[0], "/companies", { name: "Acme" })
      const [run] = await eventually(async () => {
        const runs = await runsFor(company.id)
        expect(runs).toMatchObject([{ status: "failed" }])
        return runs
      })
      expect(run!.error).toStartWith("A value in this step was not accepted.")
    },
    TIMEOUT_MS,
  )

  test(
    "an automation that reacts to another one gets the whole record",
    async () => {
      const automate = async (name: string, triggerEvent: string, action: unknown) => {
        const { id } = await admin.post<{ id: string }>(apis[0], "/automation", {
          name,
          triggerEvent,
          actions: [action],
        })
        await admin.post(apis[0], `/automation/${id}/enable`)
      }
      await automate("First", "company.created", {
        type: "update_field",
        field: "industry",
        value: "Space",
      })
      await automate("Second", "company.updated", {
        type: "create_task",
        title: "Look at {{name}}, now in {{industry}}",
      })
      await admin.post(apis[0], "/companies", { name: "Apollo" })
      await eventually(async () =>
        expect((await getDb().select().from(tasks)).map((task) => task.title)).toContain(
          "Look at Apollo, now in Space",
        ),
      )
    },
    TIMEOUT_MS,
  )

  test.each(["stopped", "hanging"] as const)(
    "while Redis is %s requests work and stay fast, and the events arrive later",
    async (state) => {
      if (state === "stopped") await redis.cut()
      else redis.freeze()
      const names = ["0", "1", "2"].map((number) => `${state}${number}`)
      const people: { id: string }[] = []
      for (const name of names) {
        const startedAt = Date.now()
        people.push(await createPerson(name))
        expect(Date.now() - startedAt).toBeLessThan(2_500)
      }
      expect((await getDb().select().from(eventOutbox)).length).toBeGreaterThanOrEqual(3)
      const [worker] = workers
      if (state === "stopped") expect((await fetch(`${worker!.url}/health`)).status).toBe(503)

      await redis.restore()
      await eventually(async () => {
        for (const [index, person] of people.entries()) {
          expect(await tasksFor(names[index]!)).toHaveLength(1)
          expect(receivedFor(person.id)).toHaveLength(1)
        }
        expect(await getDb().select().from(eventOutbox)).toEqual([])
      }, 40_000)
      expect((await fetch(`${worker!.url}/health`)).status).toBe(200)
      const ready = (await (await fetch(`${apis[0].url}/ready`)).json()) as {
        checks: Record<string, { ok: boolean }>
      }
      expect(ready.checks).toMatchObject({ redis: { ok: true }, worker: { ok: true } })
    },
    TIMEOUT_MS,
  )

  test(
    "a job that cannot succeed is reported once, without what was in it",
    async () => {
      const queue = new Queue(QueueNames.Webhooks, { connection: { url: TEST_REDIS_URL! } })
      await queue.add(webhookDeliverJob.name, { workspaceId: "ws-1", note: "private" })
      await queue.add("job.of.a.newer.version", { workspaceId: "ws-2", note: "private" })
      await queue.close()

      const failures = () => [...workers].flatMap((worker) => worker.logged("job_failed"))
      await eventually(() => expect(failures()).toHaveLength(2))
      await Bun.sleep(500)
      expect(
        failures()
          .map(({ level, workspaceId }) => [level, workspaceId])
          .sort(),
      ).toEqual([
        ["error", "ws-1"],
        ["error", "ws-2"],
      ])
      for (const worker of workers) expect(worker.output()).not.toContain("private")
    },
    TIMEOUT_MS,
  )

  test(
    "a worker that is asked to stop finishes its job first",
    async () => {
      const [first, second] = workers
      await stopWorker(first!)
      const release = receiver.hold()
      const person = await createPerson("Slow")
      await eventually(() => expect(receivedFor(person.id)).toHaveLength(1))

      const stopped = stopWorker(second!)
      await eventually(() => expect(second!.logged("shutdown_started")).toHaveLength(1))
      await Bun.sleep(1_000)
      release()

      expect(await stopped).toBe(0)
      expect(await deliveriesFor(person.id)).toMatchObject([
        { status: "succeeded", attemptCount: 1 },
      ])
      // Redis knows too, or the next worker would take the job for a lost one.
      const queue = new Queue(QueueNames.Webhooks, { connection: { url: TEST_REDIS_URL! } })
      expect(await queue.getActiveCount()).toBe(0)
      await queue.close()
      expect(receivedFor(person.id)).toHaveLength(1)
    },
    TIMEOUT_MS,
  )

  test(
    "work that was waiting in a Redis that lost everything is done anyway",
    async () => {
      // No worker is running now.
      const [delivery] = await getDb().select().from(webhookDeliveries)
      const person = await createPerson("Forgotten")
      await admin.post(apis[0], `/automation/${workflow.id}/run`, {
        entityType: "person",
        entityId: person.id,
        sample: { firstName: "Forgotten" },
      })
      const replay = await admin.post<{ id: string }>(
        apis[0],
        `/api-webhooks/deliveries/${delivery!.id}/replay`,
      )
      expect(await runsFor(person.id)).toMatchObject([{ status: "queued" }])
      await forgetJobs()

      await letTimePass()
      await startWorker()
      await reconcile()
      await eventually(async () => {
        expect(await runsFor(person.id)).toMatchObject([{ status: "succeeded" }])
        expect(await tasksFor("Forgotten")).toHaveLength(1)
        const again = (await getDb().select().from(webhookDeliveries)).find(
          (row) => row.id === replay.id,
        )
        expect(again).toMatchObject({ status: "succeeded", attemptCount: 1 })
      })
    },
    TIMEOUT_MS,
  )

  test(
    "a worker killed in the middle leaves nothing unfinished and repeats no step",
    async () => {
      const [victim] = workers
      const release = receiver.hold()
      // The step waits for this table, and the delivery for an answer.
      let unlock = () => {}
      const locked = new Promise<void>((resolve, reject) => {
        getDb()
          .transaction(async (tx) => {
            await tx.execute("LOCK TABLE tasks IN SHARE MODE")
            resolve()
            await new Promise<void>((done) => (unlock = done))
          })
          .catch(reject)
      })
      await locked
      const person = await createPerson("Crash")
      await eventually(async () => {
        expect(receivedFor(person.id)).toHaveLength(1)
        const [run] = await runsFor(person.id)
        const steps = await getDb().select().from(workflowRunSteps)
        expect(steps.filter((step) => step.runId === run!.id)).toMatchObject([
          { status: "running" },
        ])
      })

      expect(await stopWorker(victim!, "SIGKILL")).not.toBe(0)
      release()
      unlock()
      expect(await runsFor(person.id)).toMatchObject([{ status: "running" }])
      expect(await deliveriesFor(person.id)).toMatchObject([{ status: "delivering" }])

      await letTimePass()
      await startWorker()
      await reconcile()
      await eventually(async () => {
        const [run] = await runsFor(person.id)
        expect(run).toMatchObject({ status: "failed", attempts: 2 })
        expect(run!.error).toContain("was interrupted")
        const steps = await getDb().select().from(workflowRunSteps)
        expect(steps.filter((step) => step.runId === run!.id)).toMatchObject([
          { status: "interrupted" },
        ])
        expect(await deliveriesFor(person.id)).toMatchObject([
          { status: "succeeded", attemptCount: 2 },
        ])
      }, 40_000)
      expect((await tasksFor("Crash")).length).toBeLessThanOrEqual(1)

      // The customer got it twice, and can tell that it is the same.
      const [once, again] = receivedFor(person.id)
      expect(again!.headers.get(WEBHOOK_DELIVERY_HEADER)).toBe(
        once!.headers.get(WEBHOOK_DELIVERY_HEADER),
      )
      expect(again!.headers.get(WEBHOOK_ATTEMPT_HEADER)).toBe("2")
    },
    TIMEOUT_MS,
  )
})
