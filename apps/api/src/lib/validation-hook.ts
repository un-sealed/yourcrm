import { errorEnvelope, validationDetails } from "@unsealed-crm/validation"
import type { Context } from "hono"
import type { z } from "zod"

/**
 * The hook behind `zValidator(target, schema, rejectInvalid("..."))`: input
 * that breaks its schema is answered with 400 `VALIDATION_ERROR`, one
 * message, and what is wrong per field.
 *
 * The request id comes from the context, never from the header: the
 * `requestId()` middleware has checked or replaced what the caller sent, and
 * an answer that repeats the raw header names an id no log line has.
 */
export function rejectInvalid(message: string) {
  // `Context`, not `Context<AppEnv>`: zValidator types its hook against the
  // generic Hono env.
  return (result: { success: boolean; error?: z.core.$ZodError }, c: Context) => {
    if (result.success || !result.error) return undefined
    return c.json(
      errorEnvelope(
        "VALIDATION_ERROR",
        message,
        c.get("requestId"),
        validationDetails(result.error),
      ),
      400,
    )
  }
}
