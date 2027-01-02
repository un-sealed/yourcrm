import { createFetchWebhookTransport } from "@unsealed-crm/crm/src/api-webhooks"
import { createDefaultApiWebhooksService, getApiWebhooksService } from "@unsealed-crm/runtime"
import { runWorker } from "../run"

/**
 * The real worker, except that every webhook ends up at the receiver of the
 * test. The address guard is not weakened for it: it still decides about the
 * subscribed address, and only the way out of the building is another one.
 */
const receiver = process.env.TEST_WEBHOOK_RECEIVER_URL
if (!receiver) throw new Error("TEST_WEBHOOK_RECEIVER_URL is not set")

const send = createFetchWebhookTransport()
getApiWebhooksService.replace(
  createDefaultApiWebhooksService({
    resolveDns: async () => ["93.184.216.34"],
    transport: (request) => send({ ...request, url: receiver }),
  }),
)

runWorker()
