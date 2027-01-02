import { isLoopbackUrl, type Env } from "@unsealed-crm/config"

export type OriginCheck = (origin: string) => boolean

/**
 * Which websites may call the API from a browser: the web app itself and
 * `CORS_ORIGINS`. Outside production also anything on this machine, whatever
 * the port, because a development server often is not where APP_URL says.
 */
export function createOriginCheck(
  env: Pick<Env, "APP_URL" | "CORS_ORIGINS" | "NODE_ENV">,
): OriginCheck {
  const allowed = new Set([new URL(env.APP_URL).origin, ...env.CORS_ORIGINS])
  const allowLoopback = env.NODE_ENV !== "production"
  return (origin) => allowed.has(origin) || (allowLoopback && isLoopbackUrl(origin))
}
