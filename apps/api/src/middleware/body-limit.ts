import { bodyLimit as honoBodyLimit } from "hono/body-limit"
import { createMiddleware } from "hono/factory"
import { errorEnvelope } from "@unsealed-crm/validation"
import type { AppEnv } from "../hono-env"

const MB = 1024 * 1024

export const DEFAULT_BODY_LIMIT = 1 * MB

/**
 * Routes whose own validation accepts more than the default. Everything else
 * has no business sending a megabyte of JSON.
 */
const LARGER_BODIES: [path: RegExp, limit: number][] = [
  // A CSV file of up to 5 million characters, which JSON escaping can double.
  [/^\/api\/v1\/import-export\/imports\/[^/]+\/dry-run$/, 10 * MB],
  // Up to 3 million characters of text and HTML.
  [/^\/api\/v1\/email\/messages$/, 4 * MB],
  [/^\/api\/v1\/marketing\/campaigns(\/[^/]+)?$/, 4 * MB],
  // Up to 30 emails in one sequence, and hours of speech in one transcript.
  [/^\/api\/v1\/sequences\/[^/]+\/steps$/, 4 * MB],
  [/^\/api\/v1\/conversation-intelligence\/transcripts$/, 4 * MB],
]

export function bodyLimitFor(path: string): number {
  return LARGER_BODIES.find(([pattern]) => pattern.test(path))?.[1] ?? DEFAULT_BODY_LIMIT
}

/** Answer 413 before reading more than `maxSize` bytes into memory. */
export function limitBody(maxSize: number) {
  return honoBodyLimit({
    maxSize,
    onError: (c) =>
      c.json(
        errorEnvelope(
          "PAYLOAD_TOO_LARGE",
          `The request is too large. The limit is ${describeSize(maxSize)}.`,
          c.get("requestId") as string | undefined,
        ),
        413,
      ),
  })
}

/** The default for every route, with the exceptions listed above. */
export function bodyLimits() {
  const limits = new Map<number, ReturnType<typeof limitBody>>()
  return createMiddleware<AppEnv>((c, next) => {
    const size = bodyLimitFor(c.req.path)
    let limit = limits.get(size)
    if (!limit) limits.set(size, (limit = limitBody(size)))
    return limit(c, next)
  })
}

function describeSize(bytes: number): string {
  return bytes >= MB ? `${bytes / MB} MB` : `${bytes / 1024} KB`
}
