import { isLoopbackUrl } from "@unsealed-crm/config"

/**
 * Keeps the seeds out of real installations.
 *
 * They create a workspace owner whose password is printed in this repository.
 * On a real installation that account is an open door. So both seeds refuse
 * to start with NODE_ENV=production, and also when the database is on another
 * computer: a laptop with a live DATABASE_URL in its `.env` has no NODE_ENV.
 * SEED_ALLOW_PRODUCTION=1 overrides both, for a demo installation without
 * real data.
 */
export class SeedRefusedError extends Error {
  constructor(reason: string) {
    super(
      `${reason}, and the seed creates accounts with a publicly known password. ` +
        "Nothing was changed. To seed a demo installation that holds no real data, set " +
        "SEED_ALLOW_PRODUCTION=1.",
    )
    this.name = "SeedRefusedError"
  }
}

export function assertSeedAllowed(env: Record<string, string | undefined> = process.env): void {
  if (env.SEED_ALLOW_PRODUCTION === "1") return
  if (env.NODE_ENV === "production") throw new SeedRefusedError("NODE_ENV is production")
  const remote = remoteHostOf(env.DATABASE_URL ?? "")
  if (remote) throw new SeedRefusedError(`DATABASE_URL points at another computer (${remote})`)
}

/**
 * The first host in a connection string that is not this computer. Read by
 * hand, because what Postgres accepts is not always a URL: several hosts
 * separated by commas, or the folder of a local socket in place of a host.
 */
function remoteHostOf(databaseUrl: string): string | undefined {
  const [authority = ""] = databaseUrl.slice(databaseUrl.indexOf("://") + 3).split(/[?/]/)
  const hosts = decodeURIComponent(authority.slice(authority.lastIndexOf("@") + 1)).split(",")
  return hosts.find((host) => host && !host.startsWith("/") && !isLoopbackUrl(`http://${host}`))
}

/** What to print when a seed stops: a refusal explains itself, anything else needs the stack. */
export function seedFailure(err: unknown): unknown {
  return err instanceof SeedRefusedError ? err.message : err
}
