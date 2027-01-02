import {
  WorkflowActionError,
  type WorkflowActionExecutorPort,
} from "@unsealed-crm/crm/src/automation"
import { closeDb, getDb } from "@unsealed-crm/database"
import { createAutomationRepository } from "@unsealed-crm/database/src/repositories/automation-repository"
import { afterAll, expect, test } from "bun:test"
import { withReadableErrors } from "./automation"

const ctx = { workspaceId: "w", actorId: "u" }
const target = { entityType: "person", entityId: "p" }

const executorThatFails = (fail: () => Promise<never>): WorkflowActionExecutorPort =>
  withReadableErrors({ createTask: fail, updateRecordField: fail, addTag: fail, notify: fail })

afterAll(() => closeDb())

test("the run history never shows SQL", async () => {
  // Nobody listens on this port.
  const db = getDb("postgres://nobody@127.0.0.1:9/nothing")
  const query = async () => {
    await createAutomationRepository().attachTagByName(db, "w", target, "vip")
    throw new Error("expected the query to fail")
  }
  await expect(query()).rejects.toThrow("Failed query")

  const executor = executorThatFails(query)
  for (const action of [
    () => executor.createTask(ctx, { title: "x", target }),
    () => executor.updateRecordField(ctx, target, "name", "x"),
    () => executor.addTag(ctx, target, "vip"),
    () => executor.notify(ctx, { userId: "u", type: "automation", title: "x" }),
  ]) {
    await expect(action()).rejects.toThrow(
      "Something went wrong on our side, so this step was not finished.",
    )
  }
})

test("a reason that is meant for people stays as it is", async () => {
  const reason = new WorkflowActionError("person p was not found or is deleted")
  const executor = executorThatFails(() => Promise.reject(reason))
  expect(await executor.addTag(ctx, target, "vip").catch((err: unknown) => err)).toBe(reason)
})
