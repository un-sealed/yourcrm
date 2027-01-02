/**
 * Keeps the seeds out of production.
 *
 * They create a workspace owner whose password is printed in this repository.
 * On a real installation that account is an open door, so with
 * NODE_ENV=production both seeds refuse to start. SEED_ALLOW_PRODUCTION=1
 * overrides that, for a demo installation without real data.
 */
export class SeedRefusedError extends Error {
  constructor() {
    super(
      "NODE_ENV is production, and the seed creates accounts with a publicly known password. " +
        "Nothing was changed. To seed a demo installation that holds no real data, set " +
        "SEED_ALLOW_PRODUCTION=1.",
    )
    this.name = "SeedRefusedError"
  }
}

export function assertSeedAllowed(env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV === "production" && env.SEED_ALLOW_PRODUCTION !== "1") {
    throw new SeedRefusedError()
  }
}

/** What to print when a seed stops: a refusal explains itself, anything else needs the stack. */
export function seedFailure(err: unknown): unknown {
  return err instanceof SeedRefusedError ? err.message : err
}
