import type { DomainEvent } from "./envelope"

/**
 * The most an event may weigh as JSON. Nearly all are far below it and pass
 * unchanged. The exceptions carry a whole document: an article, a long note.
 * Every event is kept in Redis, in memory, until the worker is done with it,
 * and it is stored again with each workflow run and webhook delivery.
 */
export const MAX_EVENT_BYTES = 64 * 1024

/** Longest text and list that stay, tried in this order until the event fits. */
const STEPS = [
  { text: 10_000, items: 1_000 },
  { text: 2_000, items: 200 },
  { text: 500, items: 50 },
  { text: 200, items: 10 },
]

/**
 * Shorten an event that is too large.
 *
 * Only long texts and long lists are cut. Ids, names, states, numbers and
 * dates are short, so workflow conditions see what they always see, and a
 * webhook keeps its shape. `trimmed` names what was cut.
 */
export function trimEvent(event: DomainEvent, maxBytes = MAX_EVENT_BYTES): DomainEvent {
  if (sizeOf(event) <= maxBytes) return event

  for (const limits of STEPS) {
    const trimmed: string[] = []
    const shortened: DomainEvent = {
      ...event,
      ...(event.before === undefined
        ? {}
        : { before: shorten(event.before, "before", limits, trimmed) }),
      ...(event.after === undefined
        ? {}
        : { after: shorten(event.after, "after", limits, trimmed) }),
    }
    // Hundreds of paths would be as large as what they replace.
    shortened.trimmed = trimmed.slice(0, 50)
    if (sizeOf(shortened) <= maxBytes) return shortened
  }

  // Thousands of small fields. Nothing in the product is built like this, but
  // it must not fill Redis either: the ids in the envelope say what happened.
  const { before, after, ...envelope } = event
  return {
    ...envelope,
    trimmed: [
      ...(before === undefined ? [] : ["before"]),
      ...(after === undefined ? [] : ["after"]),
    ],
  }
}

function shorten(
  value: unknown,
  path: string,
  limits: { text: number; items: number },
  trimmed: string[],
): unknown {
  if (typeof value === "string") {
    if (value.length <= limits.text) return value
    trimmed.push(path)
    return `${cutText(value, limits.text)}…`
  }
  if (Array.isArray(value)) {
    if (value.length > limits.items) trimmed.push(path)
    return value
      .slice(0, limits.items)
      .map((item, index) => shorten(item, `${path}.${index}`, limits, trimmed))
  }
  // A Date knows itself how to become JSON. Taken apart it would be empty.
  if (typeof value !== "object" || value === null || value instanceof Date) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      shorten(item, `${path}.${key}`, limits, trimmed),
    ]),
  )
}

/**
 * The first `maxLength` characters. Never half an emoji: that is not valid
 * text, and Postgres refuses the whole JSON document it is in.
 */
export function cutText(text: string, maxLength: number): string {
  return text.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, "")
}

const encoder = new TextEncoder()

function sizeOf(event: DomainEvent): number {
  return encoder.encode(JSON.stringify(event)).length
}
