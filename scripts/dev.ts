/**
 * `bun run dev`: every app in watch mode, with the values of the root `.env`.
 *
 * Bun reads `.env` for its own process only. A script in package.json does not
 * get the values, and the apps start in their own folders, where there is no
 * `.env`. So turbo is started from here, with what this process has read.
 * Without that the apps quietly use the built-in addresses and ports, and may
 * talk to another project's database or Redis.
 *
 * Options go to turbo: `bun run dev --filter=@unsealed-crm/web`.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { whatIsMissing } from "../packages/database/src/dev-check"

const root = join(import.meta.dir, "..")

if (!existsSync(join(root, ".env"))) {
  console.warn("There is no .env file, so the built-in development values are used.")
  console.warn("To change one, start from the example: cp .env.example .env")
}

const missing = await whatIsMissing()
if (missing !== null) {
  console.error(missing)
  process.exit(1)
}

const turbo = Bun.spawn(["turbo", "run", "dev", ...process.argv.slice(2)], {
  cwd: root,
  env: process.env,
  stdio: ["inherit", "inherit", "inherit"],
})
// Ctrl+C reaches turbo too. Stay until it has stopped the apps.
process.on("SIGINT", () => {})
process.on("SIGTERM", () => turbo.kill("SIGTERM"))
process.exit(await turbo.exited)
