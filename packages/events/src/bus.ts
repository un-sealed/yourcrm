import type { DomainEvent } from "./envelope"

export type EventHandler = (event: DomainEvent) => void | Promise<void>

/**
 * Where domain services hand in their events. It knows nothing about Redis.
 *
 * At startup `packages/runtime` attaches a publisher to the shared bus. It
 * sends every event to the worker, and everything that reacts to events runs
 * there: nobody else subscribes to this bus.
 */
export class EventBus {
  private handlers = new Map<string, Set<EventHandler>>()
  private wildcard = new Set<EventHandler>()

  on(event: string | "*", handler: EventHandler): () => void {
    if (event === "*") {
      this.wildcard.add(handler)
      return () => {
        this.wildcard.delete(handler)
      }
    }
    const set = this.handlers.get(event) ?? new Set<EventHandler>()
    set.add(handler)
    this.handlers.set(event, set)
    return () => {
      set.delete(handler)
    }
  }

  /** Resolves when every handler is done. The first one that fails stops the rest. */
  async emit(event: DomainEvent): Promise<void> {
    const targets = [...(this.handlers.get(event.event) ?? []), ...this.wildcard]
    for (const handler of targets) {
      await handler(event)
    }
  }

  listenerCount(event?: string): number {
    if (event) return this.handlers.get(event)?.size ?? 0
    return this.wildcard.size
  }
}

let shared: EventBus | null = null

export function getEventBus(): EventBus {
  if (!shared) shared = new EventBus()
  return shared
}
