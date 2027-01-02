import {
  defineIntegrationProvider,
  IntegrationProviderError,
  isProductionRuntime,
  type IntegrationConfigField,
} from "@unsealed-crm/integrations"
import {
  createSmtpClient,
  SmtpClientError,
  type SmtpClient,
  type SmtpClientOptions,
} from "@unsealed-crm/mailer"
import { z } from "zod"
import {
  assertDeliverableWebhookUrl,
  createNodeDnsResolver,
  type WebhookDnsResolverPort,
} from "../../api-webhooks/url-guard"
import { EMAIL_OUTCOME_UNKNOWN, EmailTransportError } from "../transport-error"
import type { EmailProvider, EmailTransportAddress } from "../types"
import {
  ADMIN_CAN_FIX,
  EMAIL_SENDER_CONFIG_FIELDS,
  emailDomainOf,
  emailSenderConfigShape,
  refusalInTheirWords,
  withoutBlankSettings,
} from "./config"

/**
 * Email through the workspace's own mail server (spec 14-email).
 *
 * SMTP only carries mail out. Replies and bounces land in the mailbox of the
 * sender, and reading a mailbox needs IMAP, which this product does not have
 * yet. So this provider offers `email.send` alone.
 *
 * THE HOST IS TYPED BY A CUSTOMER and contacted from inside our network. In
 * production it has to be a public mail server: the same guard that vets
 * webhook targets resolves the name and checks every address, the connection
 * then goes to one of exactly those addresses, and only ports that mail
 * servers use are allowed. Without that, "connect" would be a way to find out
 * what runs on our private network, or to scan somebody else's.
 */

export const SMTP_EMAIL_PROVIDER_ID = "smtp"

/**
 * Submission and relay ports, with the alternatives large providers offer
 * because networks block the usual ones.
 */
const MAIL_PORTS = [25, 26, 465, 587, 588, 2465, 2525, 2587]

const IMPLICIT_TLS_PORT = 465
const SUBMISSION_PORT = 587

const RESOLVE_TIMEOUT_MS = 10_000

const NO_SERVER_NAME = "Enter the name of the mail server, such as smtp.example.com."
const NO_PORT = "Enter a port number, usually 587."

const PUBLIC_SERVER_ONLY =
  "We could not find a public mail server with that name. Check the server name."

export type SmtpEmailConfig = z.infer<ReturnType<typeof smtpEmailConfigSchema>>

export function smtpEmailConfigSchema(production: boolean) {
  return z
    .object({
      host: z
        .string({ message: NO_SERVER_NAME })
        .trim()
        .toLowerCase()
        .max(253, NO_SERVER_NAME)
        .regex(/^[a-z0-9_](?:[a-z0-9_.-]*[a-z0-9_])?$/, NO_SERVER_NAME),
      port: z.coerce
        .number({ message: NO_PORT })
        .int(NO_PORT)
        .min(1, NO_PORT)
        .max(65_535, NO_PORT)
        .optional(),
      security: z
        .enum(["starttls", "tls", "none"], { message: "Choose how the connection is encrypted." })
        .optional(),
      username: z.string().trim().max(320, "The username is too long.").optional(),
      ...emailSenderConfigShape,
    })
    .superRefine((config, ctx) => {
      const refuse = (path: string, message: string) =>
        ctx.addIssue({ code: "custom", path: [path], message })
      if (config.port === IMPLICIT_TLS_PORT && config.security === "starttls") {
        refuse("security", "Port 465 works with “TLS from the start”.")
      }
      if (!production) return
      if (config.port !== undefined && !MAIL_PORTS.includes(config.port)) {
        refuse("port", `Use a mail port: ${MAIL_PORTS.join(", ")}.`)
      }
      if (config.security === "none") {
        refuse("security", "The connection has to be encrypted.")
      }
      if (config.username === undefined) {
        refuse("username", "Enter the username of the mailbox.")
      }
    })
    .transform((config) => {
      const security = config.security ?? (config.port === IMPLICIT_TLS_PORT ? "tls" : "starttls")
      return {
        ...config,
        security,
        port: config.port ?? (security === "tls" ? IMPLICIT_TLS_PORT : SUBMISSION_PORT),
      }
    })
}

function configFields(production: boolean): IntegrationConfigField[] {
  return [
    {
      name: "host",
      label: "Mail server",
      kind: "text",
      required: true,
      placeholder: "smtp.example.com",
      bindsSecret: true,
    },
    {
      name: "port",
      label: "Port",
      kind: "number",
      required: false,
      defaultValue: SUBMISSION_PORT,
      help: "Usually 587, or 465 with TLS from the start.",
      bindsSecret: true,
    },
    {
      name: "security",
      label: "Security",
      kind: "select",
      required: false,
      defaultValue: "starttls",
      options: [
        { value: "starttls", label: "STARTTLS" },
        { value: "tls", label: "TLS from the start" },
        ...(production ? [] : [{ value: "none", label: "None (development only)" }]),
      ],
      bindsSecret: true,
    },
    {
      name: "username",
      label: "Username",
      kind: "text",
      required: production,
      help: "Often the full email address.",
      bindsSecret: true,
    },
    ...EMAIL_SENDER_CONFIG_FIELDS,
  ]
}

export type SmtpEmailProviderOptions = {
  /** Public, encrypted mail servers with a login only. Default: `isProductionRuntime()`. */
  production?: boolean
  /** Replaced in tests, where nothing may ask a real name server. */
  resolve?: WebhookDnsResolverPort
  createClient?: (options: SmtpClientOptions) => SmtpClient
  now?: () => Date
}

export function createSmtpEmailProvider(options: SmtpEmailProviderOptions = {}): EmailProvider {
  const production = options.production ?? isProductionRuntime()
  const resolve = options.resolve ?? createNodeDnsResolver()
  const createClient = options.createClient ?? createSmtpClient
  const now = options.now ?? (() => new Date())
  const schema = smtpEmailConfigSchema(production)
  const parseConfig = (config: unknown) => schema.parse(withoutBlankSettings(config))

  /** The address to connect to. In production it has been checked, not just the name. */
  async function addressOf(host: string): Promise<string> {
    if (!production) return host
    const { resolvedAddresses } = await withDeadline(
      assertDeliverableWebhookUrl(`https://${host}/`, resolve),
      RESOLVE_TIMEOUT_MS,
    )
    // Containers often have no IPv6 route although the name has an address.
    const address = resolvedAddresses.find((entry) => !entry.includes(":")) ?? resolvedAddresses[0]
    if (!address) throw new Error("no address")
    return address
  }

  async function open(config: SmtpEmailConfig, secret: string | null): Promise<SmtpClient> {
    return createClient({
      host: await addressOf(config.host),
      serverName: config.host,
      port: config.port,
      security: config.security === "none" ? "opportunistic" : config.security,
      clientName: emailDomainOf(config.fromAddress),
      auth: config.username ? { user: config.username, pass: secret ?? "" } : null,
    })
  }

  /** Connect, switch to TLS and log in. Throws a sentence for the admin. */
  async function verify(config: SmtpEmailConfig, secret: string | null): Promise<void> {
    let client: SmtpClient
    try {
      client = await open(config, secret)
    } catch (cause) {
      // One sentence for a name that does not exist and for one that points
      // into a private network. Two would tell which private names exist.
      throw new IntegrationProviderError(PUBLIC_SERVER_ONLY, { cause })
    }
    try {
      await client.verify()
    } catch (cause) {
      throw new IntegrationProviderError(describeVerifyFailure(cause, config), { cause })
    } finally {
      client.close()
    }
  }

  return defineIntegrationProvider<EmailProvider>({
    id: SMTP_EMAIL_PROVIDER_ID,
    displayName: "Your own mail server",
    description:
      "Send through any mail server with SMTP, such as the one of your company or your email provider. Replies arrive in the mailbox you send from, not here.",
    category: "email",
    capabilities: ["email.send"],
    authKind: "api_key",
    configSchema: { parse: parseConfig },
    configFields: configFields(production),
    secretLabel: "Password",
    secretIsPassword: true,
    secretHelp: "Some services need an app password here instead of your normal one.",

    connect: async ({ config, secret }) => {
      const settings = parseConfig(config)
      await verify(settings, secret)
      return { externalAccountId: settings.fromAddress, scopes: ["email.send"] }
    },

    // The password is deleted on our side, and the server keeps no record of us.
    disconnect: async () => undefined,

    healthCheck: async ({ config, secret }) => {
      try {
        await verify(parseConfig(config), secret)
        return { status: "connected" }
      } catch (error) {
        if (error instanceof IntegrationProviderError) {
          return { status: "error", message: error.message }
        }
        return { status: "error", message: "These settings no longer work. Enter them again." }
      }
    },

    async sendEmail(input, ctx) {
      let client: SmtpClient
      try {
        client = await open(parseConfig(ctx.config), ctx.secret)
      } catch (cause) {
        throw new EmailTransportError(
          `The mail server could not be found, so nothing was sent. ${ADMIN_CAN_FIX}`,
          { retryable: true, cause },
        )
      }
      try {
        const { rejected } = await client.send({
          from: mailboxOf(input.from),
          to: input.to.map(mailboxOf),
          cc: input.cc.map(mailboxOf),
          bcc: input.bcc.map(mailboxOf),
          replyTo: input.replyTo ? mailboxOf(input.replyTo) : null,
          subject: input.subject,
          text: input.bodyText,
          html: input.bodyHtml,
          messageId: input.messageId,
          inReplyTo: input.inReplyTo,
          references: input.referenceIds,
          headers: input.headers,
          attachments: input.attachments?.map((attachment) => ({ ...attachment })),
        })
        return { status: "sent", sentAt: now(), rejected }
      } catch (error) {
        throw toTransportError(error)
      } finally {
        client.close()
      }
    },
  })
}

function mailboxOf(address: EmailTransportAddress): { address: string; name: string | null } {
  return { address: address.address, name: address.name?.trim() || null }
}

function describeVerifyFailure(error: unknown, { host, port }: SmtpEmailConfig): string {
  const kind = error instanceof SmtpClientError ? error.kind : "connect"
  if (kind === "auth") {
    return (error as SmtpClientError).retryable
      ? `${host} is not accepting logins right now. Try again in a few minutes.`
      : `${host} did not accept the username and password. Some services need an app password here.`
  }
  if (kind === "tls") {
    return `${host} did not offer a safe connection on port ${port}. Check the port and the security setting.`
  }
  return `We could not connect to ${host} on port ${port}. Check the server name, the port and the security setting.`
}

/** What the person who wrote the email gets to read. They may not be an admin. */
function toTransportError(error: unknown): EmailTransportError {
  if (!(error instanceof SmtpClientError)) {
    return new EmailTransportError("This email could not be sent as it is.", { cause: error })
  }
  if (error.maybeDelivered) {
    // SMTP has no way to ask, and no way to recognise a repeat.
    return new EmailTransportError(EMAIL_OUTCOME_UNKNOWN, { maybeSent: true, cause: error })
  }
  const fail = (message: string) =>
    new EmailTransportError(message, { retryable: error.retryable, cause: error })
  switch (error.kind) {
    case "connect":
    case "timeout":
      return fail("The mail server could not be reached. Try again in a few minutes.")
    case "tls":
      return fail(
        `The mail server did not offer a safe connection, so nothing was sent. ${ADMIN_CAN_FIX}`,
      )
    case "auth":
      return fail(`The mail server did not accept the saved login. ${ADMIN_CAN_FIX}`)
    case "refused":
      return fail(
        error.retryable
          ? "The mail server is not taking this email right now. Try again in a few minutes."
          : refusalInTheirWords("The mail server refused this email", error.detail),
      )
    case "invalid":
      return fail("This email could not be sent as it is. Check the addresses.")
  }
}

async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
