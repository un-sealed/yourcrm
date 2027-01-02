import { describe, expect, test } from "bun:test"
import type { Database } from "../client"
import { createAiConnectionsRepository } from "./ai-connections-repository"
import { createIntegrationCipher } from "./integrations-repository"

const KEY = "0123456789abcdef0123456789abcdef"

/** A database that answers every select with these rows. */
function dbWith(row: Record<string, unknown>): Database {
  const query = { from: () => query, where: () => query, limit: async () => [row] }
  return { select: () => query } as unknown as Database
}

function savedWith(encryptionKey: string) {
  const sealed = createIntegrationCipher(encryptionKey).seal("sk-the-key")
  return dbWith({
    id: "c1",
    name: "Main",
    baseUrl: "https://ai.example/v1",
    model: "m",
    isActive: true,
    secretHint: "sk-t…",
    secretKeyVersion: sealed.keyVersion,
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    secretAuthTag: sealed.authTag,
  })
}

describe("ai-connections-repository", () => {
  const repository = createAiConnectionsRepository(createIntegrationCipher(KEY))

  test("the active connection comes with its key", async () => {
    const active = await repository.findActiveWithKey(savedWith(KEY))
    expect(active).toMatchObject({ id: "c1", model: "m", apiKey: "sk-the-key" })
  })

  test("a key sealed with another ENCRYPTION_KEY is missing, not an error", async () => {
    const active = await repository.findActiveWithKey(savedWith(KEY.split("").reverse().join("")))
    expect(active).toMatchObject({ id: "c1", model: "m", apiKey: null })
    expect(JSON.stringify(active)).not.toContain("secret")
  })
})
