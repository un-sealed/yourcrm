import type { ErrorDetails } from "./scrub"

/**
 * The small part of Sentry's protocol this product needs: one error event per
 * request to the envelope endpoint. Written by hand because the SDK patches
 * globals, pulls in dozens of packages and collects request data by default.
 * GlitchTip and other Sentry-compatible servers accept the same format.
 */

export type SentryEvent = Record<string, unknown> & { event_id: string }

type SentryTarget = { url: string; publicKey: string }

/** Split `https://<key>@<host>/<optional path>/<project id>`. */
export function parseSentryDsn(dsn: string): SentryTarget | null {
  if (!URL.canParse(dsn)) return null
  const { protocol, username, host, pathname } = new URL(dsn)
  const match = /^(.*)\/(\d+)\/?$/.exec(pathname)
  if (!match || !username || (protocol !== "https:" && protocol !== "http:")) return null
  return {
    url: `${protocol}//${host}${match[1]}/api/${match[2]}/envelope/`,
    publicKey: username,
  }
}

/** `at fn (file:1:2)` in Chrome and on the server, `fn@file:1:2` in Firefox and Safari. */
const FRAME_LINES = [/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/, /^(.*?)@(.+?):(\d+):(\d+)$/]
/** Longer lines are not frames, and matching a hostile one would be slow. */
const MAX_FRAME_LINE = 1_000

/** Oldest call first, as Sentry expects. */
function toFrames(frames: string) {
  return frames
    .split("\n")
    .filter((line) => line.length <= MAX_FRAME_LINE)
    .map((line) => FRAME_LINES[0]!.exec(line) ?? FRAME_LINES[1]!.exec(line))
    .filter((match) => match !== null)
    .map(([, fn, filename = "", line, column]) => ({
      ...(fn ? { function: fn } : {}),
      filename,
      lineno: Number(line),
      colno: Number(column),
      in_app: !filename.includes("node_modules") && !filename.startsWith("node:"),
    }))
    .reverse()
}

/** Build an event from already scrubbed parts. */
export function buildSentryEvent(input: {
  errors: ErrorDetails[]
  fatal: boolean
  /** Searchable, short. */
  tags: Record<string, string>
  extra: Record<string, unknown>
  release?: string
  environment?: string
}): SentryEvent {
  return {
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: input.fatal ? "fatal" : "error",
    ...(input.release ? { release: input.release } : {}),
    ...(input.environment ? { environment: input.environment } : {}),
    tags: input.tags,
    extra: input.extra,
    exception: {
      // Innermost cause first: Sentry titles the issue after the last one.
      values: [...input.errors].reverse().map((error) => ({
        type: error.type,
        value: error.code ? `${error.message} (${error.code})` : error.message,
        ...(error.frames ? { stacktrace: { frames: toFrames(error.frames) } } : {}),
      })),
    },
  }
}

export type SentryClientOptions = {
  timeoutMs?: number
  /** Reports waiting for an answer at once; more are dropped. */
  maxInFlight?: number
  /** Ceiling per minute, so one outage cannot use up the whole quota. */
  maxPerMinute?: number
  /**
   * The share of that one kind of error may use. A few reports say as much as
   * a hundred, and without this an error that keeps happening would crowd out
   * the ones nobody knows about yet.
   */
  maxPerKind?: number
  /** Told why a report was lost. Never called with the DSN. */
  onProblem?: (reason: string) => void
}

/** Sends events without ever throwing, blocking or slowing the caller. */
export class SentryClient {
  private readonly inFlight = new Set<Promise<void>>()
  private minute = { startedAt: 0, sent: 0, perKind: new Map<string, number>() }
  private pausedUntil = 0
  private readonly timeoutMs: number
  private readonly maxInFlight: number
  private readonly maxPerMinute: number
  private readonly maxPerKind: number
  private readonly onProblem: (reason: string) => void

  constructor(
    private readonly target: SentryTarget,
    options: SentryClientOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 5_000
    // More than `maxPerKind`, or a burst of one kind would take every place.
    this.maxInFlight = options.maxInFlight ?? 30
    this.maxPerMinute = options.maxPerMinute ?? 60
    this.maxPerKind = options.maxPerKind ?? 10
    this.onProblem = options.onProblem ?? (() => undefined)
  }

  /**
   * True when the event was accepted for sending, not that it arrived. `kind`
   * says which errors count as the same one for `maxPerKind`.
   */
  send(event: SentryEvent, kind = ""): boolean {
    const now = Date.now()
    if (now < this.pausedUntil || this.inFlight.size >= this.maxInFlight) return false
    if (now - this.minute.startedAt >= 60_000) {
      this.minute = { startedAt: now, sent: 0, perKind: new Map() }
    }
    const ofThisKind = this.minute.perKind.get(kind) ?? 0
    if (this.minute.sent >= this.maxPerMinute || ofThisKind >= this.maxPerKind) return false
    this.minute.sent += 1
    this.minute.perKind.set(kind, ofThisKind + 1)

    const request = this.post(event)
      .catch((err: unknown) => this.onProblem(err instanceof Error ? err.name : "unknown"))
      .finally(() => this.inFlight.delete(request))
    this.inFlight.add(request)
    return true
  }

  /** Wait for reports under way. False when some were still unsent in time. */
  async flush(timeoutMs: number): Promise<boolean> {
    if (this.inFlight.size === 0) return true
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
    const sent = Promise.all(this.inFlight).then(() => true as const)
    return Promise.race([sent, timeout]).finally(() => clearTimeout(timer))
  }

  private async post(event: SentryEvent): Promise<void> {
    const response = await fetch(this.target.url, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_client=unsealed-crm/1.0, sentry_key=${this.target.publicKey}`,
      },
      body: [
        JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }),
        JSON.stringify({ type: "event" }),
        JSON.stringify(event),
      ].join("\n"),
      signal: AbortSignal.timeout(this.timeoutMs),
      // The report goes to the configured server and nowhere else.
      redirect: "error",
    })
    await response.body?.cancel()
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"))
      this.pausedUntil = Date.now() + (seconds > 0 ? Math.min(seconds, 3_600) : 60) * 1000
    }
    if (!response.ok) this.onProblem(`http_${response.status}`)
  }
}
