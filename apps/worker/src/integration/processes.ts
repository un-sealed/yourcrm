import { dirname, join } from "node:path"
import { eventually } from "./eventually"

/**
 * The API and the worker as real processes, the way they run in production.
 * They share nothing but Postgres and Redis, and a test can kill one.
 */

const repository = join(import.meta.dir, "../../../..")

export type LogLine = { level: string; msg: string } & Record<string, unknown>

export type ServerProcess = {
  readonly url: string
  /** What it has logged under this name. */
  logged(msg: string): LogLine[]
  /** Everything it has printed, to find out why a test failed. */
  output(): string
  /** Send a signal and wait until the process is gone. Gives its exit code. */
  stop(signal?: NodeJS.Signals): Promise<number>
}

/**
 * Everything a server process reads from its environment. Nothing may be left
 * out that has a default address: it would be the developer's own Redis.
 */
export type ServerEnv = {
  DATABASE_URL: string
  REDIS_URL: string
  TEST_WEBHOOK_RECEIVER_URL: string
}

export async function startApi(env: ServerEnv): Promise<ServerProcess> {
  const port = freePort()
  return start("apps/api/src/index.ts", port, "/health", { ...env, API_PORT: String(port) })
}

/** Ready when it takes jobs. */
export async function startWorkerProcess(env: ServerEnv): Promise<ServerProcess> {
  const port = freePort()
  return start("apps/worker/src/integration/test-worker.ts", port, "/health", {
    ...env,
    WORKER_HEALTH_PORT: String(port),
  })
}

/** Two people in one workspace, see packages/database/src/seed.ts. */
export async function seed(databaseUrl: string): Promise<void> {
  const child = Bun.spawn([process.execPath, join(repository, "packages/database/src/seed.ts")], {
    env: { DATABASE_URL: databaseUrl },
    stdout: "ignore",
    stderr: "pipe",
  })
  if ((await child.exited) !== 0) throw new Error(await new Response(child.stderr).text())
}

async function start(
  entry: string,
  port: number,
  healthPath: string,
  env: Record<string, string>,
): Promise<ServerProcess> {
  const url = `http://127.0.0.1:${port}`
  const file = join(repository, entry)
  const lines: string[] = []
  const child = Bun.spawn([process.execPath, file], {
    // Bun reads the `.env` of the directory it starts in. This one has none.
    cwd: dirname(file),
    env: {
      NODE_ENV: "development",
      APP_URL: url,
      API_URL: url,
      // Nothing here stores files, and nothing listens there.
      STORAGE_ENDPOINT: "http://127.0.0.1:9",
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  void collect(child.stdout, lines)
  void collect(child.stderr, lines)

  const server: ServerProcess = {
    url,
    logged: (msg) => lines.flatMap(parseLine).filter((line) => line.msg === msg),
    output: () => lines.join("\n"),
    stop: async (signal = "SIGTERM") => {
      child.kill(signal)
      return child.exited
    },
  }
  try {
    await eventually(async () => {
      if (child.exitCode !== null) throw new Error(`${entry} ended with ${child.exitCode}`)
      const response = await fetch(`${url}${healthPath}`)
      if (!response.ok) throw new Error(`${entry} answers ${response.status}`)
    }, 20_000)
  } catch (err) {
    child.kill("SIGKILL")
    throw new Error(`${err instanceof Error ? err.message : err}\n${server.output()}`)
  }
  return server
}

async function collect(stream: ReadableStream<Uint8Array>, lines: string[]): Promise<void> {
  const decoder = new TextDecoder()
  let rest = ""
  for await (const chunk of stream) {
    const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n")
    rest = parts.pop() ?? ""
    lines.push(...parts)
  }
  if (rest !== "") lines.push(rest)
}

function parseLine(line: string): LogLine[] {
  try {
    return [JSON.parse(line) as LogLine]
  } catch {
    return []
  }
}

const FIRST_PORT = 4_300
let lastPort = FIRST_PORT - 1

/** A port nobody listens on. Each call gives another one. */
export function freePort(): number {
  for (let port = lastPort + 1; port < FIRST_PORT + 100; port++) {
    try {
      Bun.listen({ hostname: "0.0.0.0", port, socket: { data() {} } }).stop(true)
      lastPort = port
      return port
    } catch {
      // Taken. Try the next.
    }
  }
  throw new Error("No free port left for the test")
}
