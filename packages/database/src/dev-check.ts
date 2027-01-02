/**
 * Runs before `bun run dev` starts the apps.
 *
 * They start side by side, so one missing piece used to show up as several
 * different errors in several windows. This looks first and names what is
 * missing, with the command that fixes it. `bunx turbo run dev` starts the
 * apps without it, for example to work without file storage.
 */
import { existsSync } from "node:fs"
import { connect } from "node:net"
import { loadEnv, type Env } from "@unsealed-crm/config"
import { readMigrationStatus } from "./migrate"

type Addresses = Pick<Env, "DATABASE_URL" | "REDIS_URL" | "STORAGE_ENDPOINT">
type Service = { name: string; variable: keyof Addresses; host: string; port: number }

export function neededServices(env: Addresses): Service[] {
  const service = (name: string, variable: keyof Addresses, usualPort: number): Service[] => {
    // A connection string with several database hosts is valid but no URL. Not checked.
    if (!URL.canParse(env[variable])) return []
    const { hostname, port } = new URL(env[variable])
    const host = hostname.replace(/^\[|\]$/g, "") || "localhost"
    return [{ name, variable, host, port: Number(port) || usualPort }]
  }
  return [
    ...service("Postgres", "DATABASE_URL", 5432),
    ...service("Redis", "REDIS_URL", 6379),
    ...service(
      "File storage",
      "STORAGE_ENDPOINT",
      env.STORAGE_ENDPOINT.startsWith("https:") ? 443 : 80,
    ),
  ]
}

function answers({ host, port }: Service): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 3_000 })
    const done = (answered: boolean) => {
      socket.destroy()
      resolve(answered)
    }
    socket.once("connect", () => done(true))
    socket.once("timeout", () => done(false))
    socket.once("error", () => done(false))
  })
}

/** What has to be done first, in words for the person at the terminal, or null. */
export async function whatIsMissing(env: Addresses): Promise<string | null> {
  const services = neededServices(env)
  const answered = await Promise.all(services.map(answers))
  const silent = services.filter((_, index) => !answered[index])
  if (silent.length > 0) {
    return [
      "Nothing answers here:",
      ...silent.map(({ name, variable, host, port }) => `  ${name}: ${host}:${port} (${variable})`),
      "Start them with: docker compose up -d",
      "If they run somewhere else, correct the addresses in .env.",
    ].join("\n")
  }

  try {
    const migrations = await readMigrationStatus(env.DATABASE_URL, { log: () => {} })
    const pending = migrations.filter(({ state }) => state === "pending").length
    if (pending === 0) return null
    return `The database is not up to date (${pending} migrations to go). Run: bun run db:migrate`
  } catch (err) {
    return `The database cannot be used: ${err instanceof Error ? err.message : err} (DATABASE_URL)`
  }
}

async function main(): Promise<number> {
  if (!existsSync(".env")) {
    console.warn("There is no .env file, so the built-in development values are used.")
    console.warn("To change one, start from the example: cp .env.example .env")
  }
  try {
    const missing = await whatIsMissing(loadEnv())
    if (missing === null) return 0
    console.error(missing)
  } catch (err) {
    // A wrong value in .env. The message lists every one of them by name.
    console.error(err instanceof Error ? err.message : err)
  }
  return 1
}

if (import.meta.main) process.exit(await main())
