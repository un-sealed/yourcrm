import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js"
import {
  InitializeResultSchema,
  isInitializeRequest,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
  type RequestId,
} from "@modelcontextprotocol/sdk/types.js"
import type { Settings } from "./settings"

/**
 * Passes messages between a desktop program and the CRM, unchanged.
 *
 * Everything that matters happens on the server: which tools there are, who may
 * use them and what they answer. A tool added there is here at once, and there
 * is nothing on this computer to keep up to date or to tamper with.
 */

/** Long enough for any call. Without it a lost connection would hang for ever. */
const ANSWER_TIMEOUT_MS = 120_000

export type BridgeOptions = Settings & {
  /** The side of the desktop program. */
  local: Transport
  /** One line for the program's log. Never stdout, which belongs to the protocol. */
  log: (line: string) => void
}

export async function connectBridge({
  local,
  endpoint,
  apiKey,
  log,
}: BridgeOptions): Promise<void> {
  const remote = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { authorization: `Bearer ${apiKey}` } },
    fetch: askCrm,
  })
  let initializeId: RequestId | undefined

  local.onmessage = (message) => void forward(message)
  remote.onmessage = (message) => {
    // Every later request has to name the version both sides agreed on.
    if (isJSONRPCResultResponse(message) && message.id === initializeId) {
      const result = InitializeResultSchema.safeParse(message.result)
      if (result.success) remote.setProtocolVersion(result.data.protocolVersion)
    }
    void local.send(message)
  }
  local.onclose = () => void remote.close()

  async function forward(message: JSONRPCMessage): Promise<void> {
    if (isInitializeRequest(message)) initializeId = (message as { id?: RequestId }).id
    try {
      await remote.send(message)
    } catch (err) {
      const reason = explain(err, endpoint)
      log(reason)
      // Nobody waits for the answer to a notification.
      if (!isJSONRPCRequest(message)) return
      await local.send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: reason },
      })
    }
  }

  await remote.start()
  await local.start()
}

/** The CRM answered, and the answer is no. */
class RefusedError extends Error {}

async function askCrm(url: string | URL, init: RequestInit = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(ANSWER_TIMEOUT_MS)
  const response = await fetch(url, {
    ...init,
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    // Following one could carry the API key to another address.
    redirect: "manual",
  })
  // A GET only asks whether the server has something to say by itself, and the
  // transport knows what to do with a no.
  if (response.ok || init.method !== "POST") return response
  throw new RefusedError(await refusalOf(response))
}

async function refusalOf(response: Response): Promise<string> {
  const { status } = response
  if (status >= 300 && status < 400) {
    return "The address of Unsealed CRM is not right, it points to another one. Copy it again from the page API & webhooks."
  }
  const body: unknown = await response.json().catch(() => null)
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message
  if (typeof message === "string" && message !== "") return message
  return status === 404
    ? "There is no Unsealed CRM at this address. Copy it again from the page API & webhooks."
    : `Unsealed CRM cannot answer right now (${String(status)}). Try again in a moment.`
}

function explain(err: unknown, endpoint: URL): string {
  if (err instanceof RefusedError) return err.message
  if (err instanceof Error && err.name === "TimeoutError") {
    return "Unsealed CRM did not answer in time. Try again in a moment."
  }
  return `Could not reach Unsealed CRM at ${endpoint.origin}. Check the address and your internet connection.`
}
