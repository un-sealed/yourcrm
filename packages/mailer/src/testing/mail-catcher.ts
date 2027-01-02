/**
 * Reads mail back from a running Mailpit, the catcher of the development
 * setup. Integration tests use it to see what really arrived. It only ever
 * touches mail to the address it is asked about, so several can share one.
 */
export type CaughtMail = {
  id: string
  messageId: string
  subject: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  replyTo: string[]
  text: string
  html: string
  attachments: Array<{ fileName: string; contentType: string; size: number }>
  /** By name as sent, such as `In-Reply-To`. */
  headers: Record<string, string[]>
}

export type MailCatcher = {
  /** Everything to this address, oldest first. Waits until `count` are there. */
  mailTo(address: string, count?: number): Promise<CaughtMail[]>
  remove(mails: CaughtMail[]): Promise<void>
}

const WAIT_MS = 5_000

export function createMailCatcher(baseUrl: string): MailCatcher {
  const api = `${baseUrl.replace(/\/+$/, "")}/api/v1`

  async function get(path: string): Promise<unknown> {
    const response = await fetch(`${api}${path}`, { signal: AbortSignal.timeout(WAIT_MS) })
    if (!response.ok) throw new Error(`The mail catcher answered ${response.status} to ${path}`)
    return response.json()
  }

  async function idsTo(address: string): Promise<string[]> {
    const query = encodeURIComponent(`to:"${address}"`)
    const found = (await get(`/search?query=${query}&limit=200`)) as { messages: { ID: string }[] }
    return found.messages.map((message) => message.ID).reverse()
  }

  return {
    async mailTo(address, count = 1) {
      const deadline = Date.now() + WAIT_MS
      let ids = await idsTo(address)
      while (ids.length < count && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        ids = await idsTo(address)
      }
      return Promise.all(ids.map(read))
    },
    async remove(mails) {
      if (mails.length === 0) return
      await fetch(`${api}/messages`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ IDs: mails.map((mail) => mail.id) }),
      })
    },
  }

  async function read(id: string): Promise<CaughtMail> {
    type Address = { Name: string; Address: string }
    const [message, headers] = await Promise.all([
      get(`/message/${id}`) as Promise<{
        MessageID: string
        Subject: string
        From: Address
        To: Address[] | null
        Cc: Address[] | null
        Bcc: Address[] | null
        ReplyTo: Address[] | null
        Text: string
        HTML: string
        Attachments: Array<{ FileName: string; ContentType: string; Size: number }> | null
      }>,
      get(`/message/${id}/headers`) as Promise<Record<string, string[]>>,
    ])
    const print = (address: Address) =>
      address.Name ? `${address.Name} <${address.Address}>` : address.Address
    return {
      id,
      messageId: message.MessageID,
      subject: message.Subject,
      from: print(message.From),
      to: (message.To ?? []).map(print),
      cc: (message.Cc ?? []).map(print),
      bcc: (message.Bcc ?? []).map(print),
      replyTo: (message.ReplyTo ?? []).map(print),
      text: message.Text,
      html: message.HTML,
      attachments: (message.Attachments ?? []).map((attachment) => ({
        fileName: attachment.FileName,
        contentType: attachment.ContentType,
        size: attachment.Size,
      })),
      headers,
    }
  }
}
