import { zValidator as honoValidator } from "@hono/zod-validator"
import type { z } from "zod"

const querySchemas = new WeakMap<object, z.ZodType>()

/**
 * Hono's `zValidator`, which also remembers the schema of a query string.
 * `/openapi.json` describes the parameters of a route from that, so nobody
 * has to write them down a second time and they cannot drift from the code.
 */
export const zValidator = ((...args: Parameters<typeof honoValidator>) => {
  const [target, schema] = args
  const middleware = honoValidator(...args)
  if (target === "query") querySchemas.set(middleware, schema as z.ZodType)
  return middleware
}) as typeof honoValidator

/** What the query string of a route has to look like, when `handler` is the one that checks it. */
export function querySchemaOf(handler: object): z.ZodType | undefined {
  return querySchemas.get(handler)
}
