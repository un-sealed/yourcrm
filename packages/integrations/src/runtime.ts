/**
 * Whether this process runs in production.
 *
 * The whole environment is passed in on purpose. `bun build` replaces
 * `process.env.NODE_ENV` by the value it has on the building machine, so a
 * bundle built on a laptop would treat a production server as a development
 * one, and offer providers there that only pretend to deliver.
 */
export function isProductionRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env.NODE_ENV === "production"
}
