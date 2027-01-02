import type { Session } from "@unsealed-crm/auth"

/** Shared Hono context variables (request id, caller address, session). */
export type AppEnv = {
  Variables: {
    requestId: string
    /** Set by `middleware/client-ip.ts`; read it through `clientIpOf()`. */
    clientIp: string
    session: Session | null
  }
}
