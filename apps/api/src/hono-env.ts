import type { Session } from "@unsealed-crm/auth"

/** Shared Hono context variables (request id, session). */
export type AppEnv = {
  Variables: {
    requestId: string
    session: Session | null
  }
}
