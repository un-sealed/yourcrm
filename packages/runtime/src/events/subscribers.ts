import { getApiWebhooksService } from "../services/api-webhooks"
import { getAutomationService } from "../services/automation"
import type { EventSubscriber } from "./consumer"

/**
 * Everything that reacts to domain events. Add yours here, and nowhere else:
 * the worker runs this list for every event.
 */
export const eventSubscribers: readonly EventSubscriber[] = [
  // Starts the workflows that listen to this event.
  { name: "automation", handle: (event) => getAutomationService().dispatch(event) },
  // Sends it to the endpoints customers have subscribed.
  { name: "webhooks", handle: (event) => getApiWebhooksService().dispatch(event) },
]
