export type ReceivedWebhook = { headers: Headers; body: string }

export type WebhookReceiver = {
  readonly url: string
  readonly received: ReceivedWebhook[]
  /** Answer nobody until the returned function is called. */
  hold(): () => void
  /** What to answer from now on. Without an argument it says thank you again. */
  answer(response?: () => Response): void
  stop(): Promise<void>
}

/** The server of a customer who has subscribed to our webhooks. */
export function startWebhookReceiver(port: number): WebhookReceiver {
  const received: ReceivedWebhook[] = []
  let gate: Promise<void> = Promise.resolve()
  const thanks = () => new Response("thank you")
  let respond = thanks
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(request) {
      received.push({ headers: request.headers, body: await request.text() })
      await gate
      return respond()
    },
  })
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    hold() {
      let release = () => {}
      gate = new Promise((resolve) => (release = resolve))
      return release
    },
    answer(response = thanks) {
      respond = response
    },
    stop: () => server.stop(true),
  }
}
