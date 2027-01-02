import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createEmailProviders } from "@unsealed-crm/crm/src/email"
import { signIntegrationSvixWebhook } from "@unsealed-crm/crm/src/integrations"
import { closeDb, getDb } from "@unsealed-crm/database"
import { createEmailRepository } from "@unsealed-crm/database/src/repositories/email-repository"
import { getIntegrationProviderRegistry } from "@unsealed-crm/integrations"
import { createResendClient } from "@unsealed-crm/mailer"
import {
  startFakeResendServer,
  type FakeResendOptions,
  type FakeResendServer,
} from "@unsealed-crm/mailer/src/testing/fake-resend-server"
import { createMailCatcher } from "@unsealed-crm/mailer/src/testing/mail-catcher"
import { createApiClient, makeSession, type ApiResponse } from "@unsealed-crm/testing"
import { Hono } from "hono"
import type { AppEnv } from "../../hono-env"
import { __resetEnvCache } from "@unsealed-crm/config"
import { getFilesService, getStorage } from "@unsealed-crm/runtime"
import { createDefaultEmailService } from "@unsealed-crm/runtime/src/services/email"
import { createRoutes as createEmailRoutes } from "./email"
import { createRoutes as createFileRoutes } from "./files"
import { channelsEnvelope, createRoutes as createIntegrationRoutes } from "./integrations"

/**
 * Workspace email the way an admin and a colleague use it: connect an account
 * over the HTTP API, write, get an answer. Real routes, services, tables and
 * encryption. Needs a Mailpit and a migrated database, in apps/api:
 *
 *   TEST_MAIL_CATCHER_URL=http://127.0.0.1:8025 TEST_SMTP_PORT=1025 \
 *     TEST_DATABASE_URL=postgres://... bun test email.integration
 *
 * With TEST_STORAGE_URL=http://<key>:<secret>@127.0.0.1:9000/<bucket> it also sends
 * a stored file.
 *
 * Resend itself is never contacted: its stand-in holds us to the documented
 * rules. Every run works in a workspace of its own.
 */
const catcherUrl = process.env.TEST_MAIL_CATCHER_URL
const databaseUrl = process.env.TEST_DATABASE_URL
const storageUrl = process.env.TEST_STORAGE_URL

/** For a Mailpit that looks up the name of whoever connects. The README of packages/mailer says how to stop it. */
const TIMEOUT_MS = 30_000

type Message = { id: string; threadId: string; status: string; messageId: string } & Record<
  string,
  unknown
>

describe.if(Boolean(catcherUrl && databaseUrl))("workspace email through the HTTP API", () => {
  const catcher = createMailCatcher(catcherUrl ?? "")
  const run = crypto.randomUUID().slice(0, 8)

  const newOwner = () =>
    makeSession({
      role: "owner",
      workspaceId: crypto.randomUUID(),
      userId: crypto.randomUUID(),
    })

  function makeApi(session = newOwner()) {
    const app = new Hono<AppEnv>()
    app.use("*", async (c, next) => {
      c.set("session", session)
      await next()
    })
    app.route("/api/v1/integrations", createIntegrationRoutes())
    app.route("/api/v1/email", createEmailRoutes())
    app.route("/api/v1/files", createFileRoutes())
    return createApiClient({ app, session })
  }

  const messageOf = (response: ApiResponse): Message =>
    (response.expectSuccess().data as { message: Message }).message
  type Attachment = { fileName: string; fileId: string | null }
  const threadOf = (response: ApiResponse) =>
    response.expectSuccess().data as {
      thread: Record<string, unknown>
      messages: { message: Message; attachments: Attachment[] }[]
    }

  // Built once per process, and another test file may have built them on a database that is
  // closed by now.
  const forgetFiles = () => {
    getFilesService.replace(null)
    getStorage.replace(null)
  }

  // These tests write, so they never fall back to whatever database is the default.
  beforeAll(async () => {
    if (storageUrl) {
      const { origin, username, password, pathname } = new URL(storageUrl)
      Object.assign(process.env, {
        STORAGE_ENDPOINT: origin,
        STORAGE_ACCESS_KEY: decodeURIComponent(username),
        STORAGE_SECRET_KEY: decodeURIComponent(password),
        STORAGE_BUCKET: pathname.slice(1),
      })
      __resetEnvCache()
    }
    await closeDb()
    getDb(databaseUrl)
    forgetFiles()
  })
  afterAll(async () => {
    forgetFiles()
    await closeDb()
  })

  describe("smtp", () => {
    const owner = newOwner()
    const api = makeApi(owner)
    const smtp = {
      providerId: "smtp",
      displayName: "Sales",
      apiKey: "not asked for by the catcher",
      config: {
        host: new URL(catcherUrl ?? "http://127.0.0.1").hostname,
        port: Number(process.env.TEST_SMTP_PORT ?? 1025),
        security: "none",
        fromAddress: "sales@example.test",
        fromName: "Zoë from Sales",
        replyToAddress: "answers@example.test",
      },
    }

    test(
      "an account is only connected when the server really answers",
      async () => {
        const channels = async () =>
          channelsEnvelope.parse((await api.get("/api/v1/integrations/channels")).body).data.email
        expect(await channels()).toMatchObject({ available: false, status: "not_connected" })

        const closed = await api.post("/api/v1/integrations", {
          ...smtp,
          config: { ...smtp.config, port: 1 },
        })
        expect(closed.status).toBe(502)
        closed.expectError("INTEGRATION_CONNECT_FAILED")
        expect(await channels()).toMatchObject({ available: false, status: "not_connected" })

        const before = await api.post("/api/v1/email/messages", {
          to: [{ address: "ada@example.org" }],
          bodyText: "Too early",
        })
        expect(before.status).toBe(422)
        expect(before.expectError("EMAIL_CONNECTION_UNAVAILABLE").error.message).toBe(
          "No email account is connected yet. An admin can connect one under Integrations.",
        )

        const connected = await api.post("/api/v1/integrations", smtp)
        expect(connected.status).toBe(201)
        expect(JSON.stringify(connected.body)).not.toContain(smtp.apiKey)
        // It replaced the attempt that failed, and nothing else.
        const list = (await api.get("/api/v1/integrations")).expectSuccess().data
        expect(list).toMatchObject([{ displayName: "Sales", status: "connected" }])
        expect(await channels()).toMatchObject({ available: true, simulated: false, reason: null })
      },
      TIMEOUT_MS,
    )

    test(
      "a conversation arrives as one thread, with every header in its place",
      async () => {
        const to = `ada-${run}@example.org`
        const cc = `cc-${run}@example.org`
        const bcc = `bcc-${run}@example.org`
        const first = await api.post("/api/v1/email/messages", {
          subject: "Angebot für Zoë & Söhne 👋",
          to: [{ address: to, name: "Ada Lovelace" }],
          cc: [{ address: cc }],
          bcc: [{ address: bcc }],
          bodyText: "Hello Ada,\n\nhere is the offer.",
          bodyHtml:
            '<p>Hello Ada,</p><p>here is the <a href="https://example.test/offer">offer</a>.</p><script>x()</script>',
        })
        expect(first.status).toBe(201)
        const one = messageOf(first)
        expect(one.status).toBe("sent")
        expect(one).not.toHaveProperty("bodyHtml")

        const [caught] = await catcher.mailTo(to)
        expect(caught).toMatchObject({
          messageId: one.messageId,
          subject: "Angebot für Zoë & Söhne 👋",
          from: "Zoë from Sales <sales@example.test>",
          to: [`Ada Lovelace <${to}>`],
          cc: [cc],
          replyTo: ["Zoë from Sales <answers@example.test>"],
        })
        expect(caught?.text).toContain("here is the offer.")
        expect(caught?.html).toContain('<a href="https://example.test/offer"')
        expect(caught?.html).not.toContain("script")
        // The catcher lists whoever is on the envelope only. That no header
        // names them is tested in packages/mailer, on the raw bytes.
        expect(caught?.bcc).toEqual([bcc])
        expect(caught?.headers).not.toHaveProperty("In-Reply-To")

        // A colleague goes on in the thread, then answers that email.
        const two = messageOf(
          await api.post("/api/v1/email/messages", {
            threadId: one.threadId,
            subject: "Re: Angebot für Zoë & Söhne 👋",
            to: [{ address: to }],
            bodyText: "Any questions?",
          }),
        )
        const three = messageOf(
          await api.post("/api/v1/email/messages", {
            replyToMessageId: two.id,
            subject: "Re: Angebot für Zoë & Söhne 👋",
            to: [{ address: to }],
            bodyText: "A last try.",
          }),
        )
        const all = await catcher.mailTo(to, 3)
        expect(all.map((mail) => mail.messageId)).toEqual([
          one.messageId,
          two.messageId,
          three.messageId,
        ])
        expect(all[1]?.headers).toMatchObject({
          "In-Reply-To": [`<${one.messageId}>`],
          References: [`<${one.messageId}>`],
        })
        expect(all[2]?.headers).toMatchObject({
          "In-Reply-To": [`<${two.messageId}>`],
          References: [`<${one.messageId}> <${two.messageId}>`],
        })

        const { thread, messages } = threadOf(
          await api.get(`/api/v1/email/threads/${one.threadId}`),
        )
        expect(thread.messageCount).toBe(3)
        expect(messages.map(({ message }) => message.id)).toEqual([one.id, two.id, three.id])
        expect(JSON.stringify(messages)).not.toContain("bodyHtml")
        await catcher.remove(all)
      },
      TIMEOUT_MS,
    )

    test.if(Boolean(storageUrl))(
      "a stored file goes out as an attachment, and only to where its sender may send it",
      async () => {
        const body = new TextEncoder().encode("%PDF-1.7 the offer")
        const started = await api.post("/api/v1/files/uploads", {
          fileName: 'Angebot "Zoë" 報告.pdf',
          mimeType: "application/pdf",
          sizeBytes: body.length,
        })
        const { id: fileId, upload } = started.expectSuccess().data as {
          id: string
          upload: { url: string; headers: Record<string, string> }
        }
        const to = `files-${run}@example.org`
        const email = {
          to: [{ address: to }],
          bodyText: "See the file.",
          attachments: [{ fileId }],
        }
        // Announced is not uploaded.
        expect((await api.post("/api/v1/email/messages", email)).status).toBe(404)
        await fetch(upload.url, { method: "PUT", headers: upload.headers, body })
        expect((await api.post(`/api/v1/files/uploads/${fileId}/confirm`)).status).toBe(200)

        const colleague = makeApi(
          makeSession({
            role: "member",
            workspaceId: owner.workspaceId,
            userId: crypto.randomUUID(),
          }),
        )
        expect((await colleague.post("/api/v1/email/messages", email)).status).toBe(404)
        expect((await colleague.get(`/api/v1/files/${fileId}/download-url`)).status).toBe(404)

        const sent = await api.post("/api/v1/email/messages", email)
        expect(sent.status).toBe(201)
        expect(sent.expectSuccess().data).toMatchObject({
          attachments: [{ fileId, fileName: 'Angebot "Zoë" 報告.pdf', sizeBytes: body.length }],
        })
        const [caught] = await catcher.mailTo(to)
        expect(caught?.attachments).toEqual([
          { fileName: 'Angebot "Zoë" 報告.pdf', contentType: "application/pdf", size: body.length },
        ])

        // The colleague reads the conversation, so the file in it opens as well.
        const thread = await colleague.get(`/api/v1/email/threads/${messageOf(sent).threadId}`)
        expect(JSON.stringify(thread.body)).toContain(fileId)
        expect(JSON.stringify(thread.body)).not.toContain("storageKey")
        const link = await colleague.get(`/api/v1/files/${fileId}/download-url`)
        const opened = await fetch((link.expectSuccess().data as { url: string }).url)
        expect(new Uint8Array(await opened.arrayBuffer())).toEqual(body)
        expect((await makeApi().get(`/api/v1/files/${fileId}/download-url`)).status).toBe(404)
      },
      TIMEOUT_MS,
    )
  })

  test(
    "a mailbox can be connected again after it was disconnected, and only once",
    async () => {
      const api = makeApi()
      const connect = () =>
        api.post("/api/v1/integrations", {
          providerId: "smtp",
          displayName: "Sales",
          apiKey: "not asked for by the catcher",
          config: {
            host: new URL(catcherUrl ?? "http://127.0.0.1").hostname,
            port: Number(process.env.TEST_SMTP_PORT ?? 1025),
            security: "none",
            fromAddress: "again@example.test",
          },
        })
      const idOf = (response: ApiResponse) =>
        (response.expectSuccess().data as { connection: { id: string } }).connection.id
      const first = idOf(await connect())
      expect((await api.delete(`/api/v1/integrations/${first}`)).status).toBe(200)
      expect(idOf(await connect())).toBe(first)

      const twice = await Promise.all([connect(), connect()])
      expect(twice.map((response) => response.status)).toEqual([409, 409])
      twice[0]?.expectError("ALREADY_CONNECTED")
      const list = (await api.get("/api/v1/integrations")).expectSuccess().data
      expect(list).toMatchObject([{ id: first, status: "connected" }])
      const sent = await api.post("/api/v1/email/messages", {
        to: [{ address: `again-${run}@example.org` }],
        bodyText: "Back again",
      })
      expect(messageOf(sent).status).toBe("sent")
      await catcher.remove(await catcher.mailTo(`again-${run}@example.org`))
    },
    TIMEOUT_MS,
  )

  test(
    "an email that failed is sent again once, however many ask",
    async () => {
      const session = newOwner()
      const connected = await makeApi(session).post("/api/v1/integrations", {
        providerId: "smtp",
        displayName: "Sales",
        apiKey: "not asked for by the catcher",
        config: {
          host: new URL(catcherUrl ?? "http://127.0.0.1").hostname,
          port: Number(process.env.TEST_SMTP_PORT ?? 1025),
          security: "none",
          fromAddress: "sales@example.test",
        },
      })
      expect(connected.status).toBe(201)
      const to = `once-${run}@example.org`
      const workspaceId = session.workspaceId ?? ""
      const ctx = { workspaceId, actorId: session.user.id, role: "owner" }
      const send = () =>
        createDefaultEmailService().sendMessage(
          ctx,
          { to: [{ address: to }], bodyText: "Only once" },
          { idempotencyKey: `once-${run}` },
        )
      const { message } = await send()
      // As if the mail server had said no.
      await createEmailRepository().updateMessage(getDb(), workspaceId, message.id, {
        status: "failed",
        lastError: "The mail server refused this email.",
        lastErrorAt: new Date(),
      })
      const again = await Promise.allSettled(Array.from({ length: 5 }, send))
      expect(again.filter((result) => result.status === "fulfilled").length).toBeGreaterThan(0)
      const caught = await catcher.mailTo(to, 2)
      await catcher.remove(caught)
      expect(caught).toHaveLength(2)
    },
    TIMEOUT_MS,
  )

  describe("resend", () => {
    const owner = newOwner()
    const api = makeApi(owner)
    const secret = `whsec_${Buffer.from("a signing secret of 24 b").toString("base64")}`
    const received: Record<string, unknown> = {}
    const receivedFiles: NonNullable<FakeResendOptions["receivedFiles"]> = {}
    let resend: FakeResendServer
    let connectionId = ""

    beforeAll(async () => {
      resend = await startFakeResendServer({ received, receivedFiles })
      // The provider of the app, pointed at the stand-in.
      const email = createDefaultEmailService()
      for (const provider of createEmailProviders({
        handlers: {
          onInboundEmail: (input) => email.receiveInboundEmail(input),
          onInboundFiles: (input) => email.receiveFiles(input),
          onDeliveryUpdate: (input) => email.recordDelivery(input),
        },
        resend: {
          createClient: (options) => createResendClient({ ...options, baseUrl: resend.baseUrl }),
        },
      })) {
        if (provider.id === "resend") getIntegrationProviderRegistry().replace(provider)
      }
    })
    afterAll(() => resend.close())

    async function deliver(event: unknown, signWith = secret) {
      const rawBody = JSON.stringify(event)
      const id = `msg_${crypto.randomUUID()}`
      const headers = signIntegrationSvixWebhook({
        secret: signWith,
        id,
        sentAt: new Date(),
        rawBody,
      })
      const post = () =>
        api.request(`/api/v1/integrations/${connectionId}/webhook`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: rawBody,
        })
      return { first: await post(), again: await post() }
    }

    const statusOf = async (id: string) =>
      messageOf(await api.get(`/api/v1/email/messages/${id}`)).status

    test("a wrong key and a foreign domain are refused when connecting", async () => {
      const connect = (apiKey: string, fromAddress: string) =>
        api.post("/api/v1/integrations", {
          providerId: "resend",
          displayName: "Resend",
          apiKey,
          webhookSecret: secret,
          config: { fromAddress, fromName: "Sales" },
        })
      expect((await connect("re_wrong", "sales@example.test")).status).toBe(502)
      expect((await connect("re_full", "sales@not-ours.test")).status).toBe(502)

      const connected = await connect("re_full", "sales@example.test")
      expect(connected.status).toBe(201)
      const detail = connected.expectSuccess().data as { connection: { id: string } }
      connectionId = detail.connection.id
    })

    test("an email is followed from sending to the answer, in one thread", async () => {
      const sent = messageOf(
        await api.post("/api/v1/email/messages", {
          subject: "Offer",
          to: [{ address: "ada@example.org" }],
          bodyText: "Here it is.",
        }),
      )
      expect(sent.status).toBe("sent")
      const [accepted] = resend.emails
      expect(accepted?.body).toMatchObject({
        from: "Sales <sales@example.test>",
        to: ["ada@example.org"],
        subject: "Offer",
        text: "Here it is.",
        tags: [{ name: "crm_message", value: sent.id }],
      })

      const news = (type: string, data: Record<string, unknown> = {}) => ({
        type,
        created_at: new Date().toISOString(),
        data: { email_id: accepted?.id, tags: { crm_message: sent.id }, ...data },
      })
      const forged = await deliver(news("email.bounced"), `whsec_${btoa("somebody else's secret")}`)
      expect(forged.first.status).toBe(401)
      expect(await statusOf(sent.id)).toBe("sent")

      const delivered = await deliver(news("email.delivered"))
      expect([delivered.first.status, delivered.again.status]).toEqual([202, 200])
      expect(await statusOf(sent.id)).toBe("delivered")

      // Ada answers. Her program quotes the id Resend gave the email, and the
      // references we sent along, which is how the thread is found again.
      const references = (accepted?.body.headers as Record<string, string>).References
      received.in_1 = {
        id: "in_1",
        html: '<p onclick="steal()">Yes please</p><img src="https://tracker.example/p.gif">',
        text: "Yes please\n\u0000",
        headers: {
          from: "Ada Lovelace <ada@example.org>",
          references: `${references} <resend-own-id@example.test>`,
          "in-reply-to": "<resend-own-id@example.test>",
        },
      }
      const inbound = await deliver({
        type: "email.received",
        created_at: new Date().toISOString(),
        data: {
          email_id: "in_1",
          created_at: new Date().toISOString(),
          from: "ada@example.org",
          to: ["sales@example.test"],
          cc: [],
          bcc: [],
          message_id: `<answer-${run}@mail.example.org>`,
          subject: "Re: Offer\u0000",
          attachments: [],
        },
      })
      expect([inbound.first.status, inbound.again.status]).toEqual([202, 200])

      const { messages } = threadOf(await api.get(`/api/v1/email/threads/${sent.threadId}`))
      expect(messages.map(({ message }) => message.direction)).toEqual(["outbound", "inbound"])
      expect(messages[1]?.message).toMatchObject({
        status: "received",
        subject: "Re: Offer",
        fromAddress: "ada@example.org",
        bodyText: "Yes please",
      })

      const bounced = await deliver(
        news("email.bounced", { bounce: { type: "Permanent", message: "No such mailbox" } }),
      )
      expect(bounced.first.status).toBe(202)
      expect(await statusOf(sent.id)).toBe("bounced")
    })

    test.if(Boolean(storageUrl))(
      "the files of an email are stored, those that failed come with the next delivery",
      async () => {
        const pdf = new TextEncoder().encode("%PDF-1.7 signed")
        const describe = (id: string, filename: string, content_type: string) => ({
          id,
          filename,
          content_type,
          content_disposition: "attachment",
          content_id: null,
        })
        received.in_2 = {
          id: "in_2",
          text: "Signed, see attached.",
          headers: { from: "Ada <ada@example.org>" },
        }
        receivedFiles.in_2 = [
          { id: "f1", content: pdf },
          { id: "f3", content: pdf },
        ]
        const event = {
          type: "email.received",
          data: {
            email_id: "in_2",
            from: "ada@example.org",
            to: ["sales@example.test"],
            message_id: `<files-${run}@mail.example.org>`,
            subject: `Signed offer ${run}`,
            attachments: [
              describe("f1", 'Vertrag "Zoë" 契約.pdf', "application/pdf"),
              describe("f2", "photo.jpg", "image/jpeg"),
              describe("f3", "setup.exe", "application/octet-stream"),
            ],
          },
        }
        // The list names the photo, its link does not work yet.
        const photo = {
          id: "f2",
          content: new Uint8Array(20_000),
          broken: true,
          wait: () => Promise.resolve(),
        }
        receivedFiles.in_2.push(photo)
        expect((await deliver(event)).first.status).toBe(500)

        const list = (
          await api.get(`/api/v1/email/threads?query=Signed offer ${run}`)
        ).expectSuccess()
        const [thread] = list.data as { id: string }[]
        const files = async () =>
          threadOf(
            await api.get(`/api/v1/email/threads/${thread?.id}`),
          ).messages[0]?.attachments.sort((a, b) => b.fileName.localeCompare(a.fileName))
        const first = await files()
        const contract = first?.[0]?.fileId
        expect(contract).toBeString()
        expect(first).toMatchObject([
          { fileName: 'Vertrag "Zoë" 契約.pdf', sizeBytes: pdf.length },
          { fileName: "setup.exe", fileId: null },
          { fileName: "photo.jpg", fileId: null },
        ])

        // Resend gave up waiting and delivers again, and both deliveries fetch the photo.
        photo.broken = false
        const both = Promise.withResolvers<void>()
        let fetching = 0
        photo.wait = () => {
          fetching += 1
          if (fetching === 2) both.resolve()
          return both.promise
        }
        const deliveries = await Promise.all([deliver(event), deliver(event)])
        expect(deliveries.map(({ first }) => first.status)).toEqual([202, 202])
        expect(fetching).toBe(2)
        const photos = (await api.get("/api/v1/files?query=photo.jpg")).expectSuccess()
        expect(photos.data).toMatchObject([{ attachedTo: { type: "email", id: thread?.id } }])
        const second = await files()
        expect(second?.[0]?.fileId).toBe(contract ?? "")
        expect(second?.[1]?.fileId).toBeNull()
        expect(second?.[2]?.fileId).toBeString()
        expect(second?.[2]).toMatchObject({ sizeBytes: 20_000 })

        // Everybody who reads the mailbox can open it, another workspace cannot.
        const as = (workspaceId: string) =>
          makeApi(makeSession({ role: "member", workspaceId, userId: crypto.randomUUID() }))
        const link = `/api/v1/files/${contract}/download-url`
        const { url } = (await as(owner.workspaceId ?? "").get(link)).expectSuccess().data as {
          url: string
        }
        const file = await fetch(url)
        expect(await file.text()).toBe("%PDF-1.7 signed")
        expect(file.headers.get("content-disposition")).toContain("attachment")
        expect((await as(crypto.randomUUID()).get(link)).status).toBe(404)
      },
      TIMEOUT_MS,
    )

    test("an id that is none is an unknown connection, not a database error", async () => {
      const res = await api.request("/api/v1/integrations/not-a-uuid/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
      expect(res.status).toBe(401)
    })
  })
})
