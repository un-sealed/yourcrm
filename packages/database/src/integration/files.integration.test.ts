import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { createEmailRepository } from "../repositories/email-repository"
import { createFilesRepository } from "../repositories/files-repository"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/** Who may see which file, and how much a workspace may store: both are decided in SQL. */
describe.skipIf(!TEST_DATABASE_URL)("files (integration)", () => {
  const WS = randomUUID()
  const OTHER_WS = randomUUID()
  const ANNA = randomUUID()
  const BEN = randomUUID()
  const LATER = new Date(Date.now() + 3_600_000)
  const repository = createFilesRepository()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  const upload = async (fileName: string, more: object = {}, actorId = ANNA, workspaceId = WS) => {
    const input = { fileName, sizeBytes: 10, storageKey: `${workspaceId}/x/${fileName}`, ...more }
    const options = { limitBytes: null, discardAfter: LATER }
    const started = await repository.reserveUpload(db, workspaceId, input, actorId, options)
    return (await repository.confirmUpload(db, workspaceId, started!.id))!
  }
  const namesFor = async (visibleTo: string | null, more: object = {}) => {
    const page = await repository.search(db, { workspaceId: WS, visibleTo, limit: 100, ...more })
    return page.data.map((file) => file.fileName).sort()
  }

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`
      INSERT INTO workspaces (id, name, slug)
      VALUES (${WS}, 'A', 'files-a'), (${OTHER_WS}, 'B', 'files-b')`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("a file is seen by whoever may open what it hangs on", async () => {
    const [person, company, deal, ticket, thread, message] = Array.from({ length: 6 }, randomUUID)
    await admin`INSERT INTO people (id, workspace_id, owner_id, first_name, last_name)
      VALUES (${person!}, ${WS}, ${BEN}, 'Ada', 'Lovelace')`
    await admin`INSERT INTO companies (id, workspace_id, created_by, name)
      VALUES (${company!}, ${WS}, ${BEN}, 'Acme')`
    await admin`INSERT INTO deals (id, workspace_id, owner_id, name)
      VALUES (${deal!}, ${WS}, ${ANNA}, 'Big deal')`
    await admin`INSERT INTO tickets (id, workspace_id, requester_id, subject)
      VALUES (${ticket!}, ${WS}, ${person!}, 'Broken')`
    await admin`INSERT INTO email_threads (id, workspace_id) VALUES (${thread!}, ${WS})`
    await admin`INSERT INTO email_messages
      (id, workspace_id, thread_id, direction, status, from_address, subject)
      VALUES (${message!}, ${WS}, ${thread!}, 'inbound', 'received', 'ada@example.com', 'The offer')`

    await upload("annas-own.txt")
    await upload("on-bens-person.txt", { subjectType: "person", subjectId: person })
    await upload("on-bens-company.txt", { subjectType: "company", subjectId: company })
    await upload("on-annas-deal.txt", { subjectType: "deal", subjectId: deal }, BEN)
    await upload("on-the-ticket.txt", { subjectType: "ticket", subjectId: ticket }, BEN)
    const mailed = await upload("mailed.txt", {}, BEN)
    await admin`INSERT INTO email_attachments (workspace_id, email_message_id, file_name, file_id)
      VALUES (${WS}, ${message!}, 'mailed.txt', ${mailed.id})`
    await upload("elsewhere.txt", {}, ANNA, OTHER_WS)

    // Anna uploaded two of Ben's files. That does not keep them open to her.
    expect(await namesFor(ANNA)).toEqual([
      "annas-own.txt",
      "mailed.txt",
      "on-annas-deal.txt",
      "on-the-ticket.txt",
    ])
    expect(await namesFor(BEN)).toEqual([
      "mailed.txt",
      "on-bens-company.txt",
      "on-bens-person.txt",
      "on-the-ticket.txt",
    ])
    expect(await namesFor(null)).toHaveLength(6)
    expect(await namesFor(null, { subjectType: "person", subjectId: person })).toEqual([
      "on-bens-person.txt",
    ])
    expect(await namesFor(ANNA, { subjectType: "person", subjectId: person })).toEqual([])

    const byName = new Map(
      (await repository.search(db, { workspaceId: WS })).data.map((f) => [
        f.fileName,
        f.attachedTo,
      ]),
    )
    expect(byName.get("on-bens-person.txt")).toEqual({
      type: "person",
      id: person!,
      name: "Ada Lovelace",
    })
    expect(byName.get("on-the-ticket.txt")?.name).toBe("Broken")
    expect(byName.get("mailed.txt")).toEqual({ type: "email", id: thread!, name: "The offer" })
    expect(byName.get("annas-own.txt")).toBeNull()

    // One file at a time follows the same rule as the list.
    const secret = (await repository.search(db, { workspaceId: WS, query: "bens-person" })).data[0]!
    expect(await repository.findVisible(db, WS, secret.id, { visibleTo: ANNA })).toBeNull()
    expect((await repository.findVisible(db, WS, secret.id, { visibleTo: BEN }))?.id).toBe(
      secret.id,
    )
    expect(await repository.findVisible(db, OTHER_WS, secret.id)).toBeNull()
    expect(await repository.findVisible(db, WS, "not-an-id")).toBeNull()

    expect(await repository.isSubjectVisible(db, WS, "person", person!, ANNA)).toBe(false)
    expect(await repository.isSubjectVisible(db, WS, "person", person!, BEN)).toBe(true)
    expect(await repository.isSubjectVisible(db, WS, "ticket", ticket!, ANNA)).toBe(true)
    expect(await repository.isSubjectVisible(db, OTHER_WS, "person", person!)).toBe(false)

    // A record in the trash takes its files with it, and brings them back.
    await admin`UPDATE deals SET deleted_at = now() WHERE id = ${deal!}`
    expect(await namesFor(ANNA)).not.toContain("on-annas-deal.txt")
    expect(await namesFor(null)).not.toContain("on-annas-deal.txt")
    await admin`UPDATE deals SET deleted_at = NULL WHERE id = ${deal!}`
    expect(await namesFor(ANNA)).toContain("on-annas-deal.txt")

    // Sent by email, Ben's file is open to Anna as well. Whose company it hangs on is not.
    const [ofBen] = (await repository.search(db, { workspaceId: WS, query: "bens-company" })).data
    await admin`INSERT INTO email_attachments (workspace_id, email_message_id, file_name, file_id)
      VALUES (${WS}, ${message!}, 'on-bens-company.txt', ${ofBen!.id})`
    const hangsOn = async (visibleTo: string | null) => {
      const [listed] = (
        await repository.search(db, { workspaceId: WS, visibleTo, query: "bens-company" })
      ).data
      const single = await repository.findVisible(db, WS, ofBen!.id, { visibleTo })
      expect(single?.attachedTo).toEqual(listed!.attachedTo)
      return single?.attachedTo?.name
    }
    expect(await hangsOn(BEN)).toBe("Acme")
    expect(await hangsOn(null)).toBe("Acme")
    expect(await hangsOn(ANNA)).toBe("The offer")
  })

  test("uploads that start together cannot take more than there is", async () => {
    const workspaceId = randomUUID()
    const limit = 100
    const start = (size: number) =>
      repository.reserveUpload(
        db,
        workspaceId,
        { fileName: "part.bin", sizeBytes: size, storageKey: `${workspaceId}/x/part.bin` },
        ANNA,
        { limitBytes: limit, discardAfter: LATER },
      )
    const started = await Promise.all(Array.from({ length: 12 }, () => start(30)))
    expect(started.filter((file) => file !== null)).toHaveLength(3)
    expect(await repository.usedBytes(db, workspaceId)).toBe(90)
    expect((await start(10))?.status).toBe("pending")
    expect(await start(1)).toBeNull()

    // What is in the trash still takes up space, what was given up does not.
    const [first, second] = started.filter((file) => file !== null)
    await repository.confirmUpload(db, workspaceId, first!.id)
    await repository.setDeleted(db, workspaceId, first!.id, true)
    expect(await start(1)).toBeNull()
    expect(await repository.giveUp(db, workspaceId, second!.id, LATER)).toBe(true)
    expect(await start(30)).not.toBeNull()
  })

  test("an unconfirmed upload is nobody's file, and becomes one only once", async () => {
    const workspaceId = randomUUID()
    const input = { fileName: "new.pdf", sizeBytes: 5, storageKey: `${workspaceId}/x/new.pdf` }
    const { id } = (await repository.reserveUpload(db, workspaceId, input, ANNA, {
      limitBytes: null,
      discardAfter: LATER,
    }))!
    const visible = async () => [
      (await repository.search(db, { workspaceId })).data.length,
      await repository.findVisible(db, workspaceId, id),
      await repository.update(db, workspaceId, id, { fileName: "x" }),
      await repository.setDeleted(db, workspaceId, id, true),
    ]
    expect(await visible()).toEqual([0, null, null, false])
    expect(await repository.findUpload(db, workspaceId, id, BEN)).toBeNull()
    expect((await repository.findUpload(db, workspaceId, id, ANNA))?.status).toBe("pending")

    const confirmed = await Promise.all([
      repository.confirmUpload(db, workspaceId, id),
      repository.confirmUpload(db, workspaceId, id),
    ])
    expect(confirmed.filter((file) => file !== null)).toHaveLength(1)
    expect(await repository.giveUp(db, workspaceId, id, LATER)).toBe(false)
    expect((await repository.findVisible(db, workspaceId, id))?.fileName).toBe("new.pdf")
  })

  test("trash, restore, and what the clean-up may take", async () => {
    const workspaceId = randomUUID()
    const keep = await upload("keep.txt", {}, ANNA, workspaceId)
    const gone = await upload("gone.txt", {}, ANNA, workspaceId)
    expect(await repository.purge(db, workspaceId, gone.id)).toBe(false)
    expect(await repository.setDeleted(db, workspaceId, gone.id, true, BEN)).toBe(true)
    expect(await repository.setDeleted(db, workspaceId, gone.id, true)).toBe(false)
    expect(await repository.findVisible(db, workspaceId, gone.id)).toBeNull()
    expect((await repository.findVisible(db, workspaceId, gone.id, { deleted: true }))?.id).toBe(
      gone.id,
    )
    const trash = await repository.search(db, { workspaceId, deleted: true })
    expect(trash.data.map((file) => file.id)).toEqual([gone.id])

    const input = { fileName: "half.bin", sizeBytes: 5, storageKey: `${workspaceId}/x/half.bin` }
    const half = (await repository.reserveUpload(db, workspaceId, input, ANNA, {
      limitBytes: null,
      discardAfter: LATER,
    }))!
    const removable = async (kind: "unfinished-uploads" | "deleted-files", before: Date) =>
      (await repository.listRemovable(db, kind, before, 1_000))
        .filter((file) => file.workspaceId === workspaceId)
        .map((file) => file.id)
    const past = new Date(Date.now() - 60_000)
    const future = new Date(Date.now() + 60_000)
    expect(await removable("unfinished-uploads", future)).toEqual([])
    await repository.giveUp(db, workspaceId, half.id, new Date())
    expect(await repository.findUpload(db, workspaceId, half.id, ANNA)).toBeNull()
    expect(await repository.confirmUpload(db, workspaceId, half.id)).toBeNull()
    expect(await removable("unfinished-uploads", past)).toEqual([])
    expect(await removable("unfinished-uploads", future)).toEqual([half.id])
    expect(await repository.purge(db, workspaceId, half.id)).toBe(true)
    expect(await removable("deleted-files", past)).toEqual([])
    expect(await removable("deleted-files", future)).toEqual([gone.id])

    expect(await repository.setDeleted(db, workspaceId, gone.id, false)).toBe(true)
    expect(await repository.purge(db, workspaceId, gone.id)).toBe(false)
    await repository.setDeleted(db, workspaceId, gone.id, true)
    expect(await repository.purge(db, workspaceId, gone.id)).toBe(true)
    expect((await repository.search(db, { workspaceId })).data.map((f) => f.id)).toEqual([keep.id])
  })

  test("the search box finds names with the letters that mean something to SQL", async () => {
    const workspaceId = randomUUID()
    for (const name of ["100%.txt", "100 percent.txt", "a_b.txt", "axb.txt"]) {
      await upload(name, {}, ANNA, workspaceId)
    }
    const find = async (query: string) =>
      (await repository.search(db, { workspaceId, query })).data.map((file) => file.fileName)
    expect(await find("100%")).toEqual(["100%.txt"])
    expect(await find("a_b")).toEqual(["a_b.txt"])
  })

  test("the type filter takes one type, or all of a kind", async () => {
    const workspaceId = randomUUID()
    const types = { "a.png": "image/png", "b.jpg": "image/jpeg", "c.pdf": "application/pdf" }
    for (const [name, mimeType] of Object.entries(types)) {
      await upload(name, { mimeType }, ANNA, workspaceId)
    }
    const find = async (mimeType: string) =>
      (await repository.search(db, { workspaceId, mimeType })).data
        .map((file) => file.fileName)
        .sort()
    expect(await find("image/png")).toEqual(["a.png"])
    expect(await find("image/*")).toEqual(["a.png", "b.jpg"])
    expect(await find("%/*")).toEqual([])
  })

  test("a picture inside the text of an email can be opened, and stays out of the list", async () => {
    const mail = createEmailRepository()
    const workspaceId = randomUUID()
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${workspaceId}, 'C', ${workspaceId})`
    const thread = await mail.createThread(db, workspaceId, {
      normalizedSubject: "hello",
      participantKey: "ada@example.org",
    })
    const { attachments } = await mail.createMessage(db, workspaceId, {
      threadId: thread.id,
      subject: "Hello",
      direction: "inbound",
      status: "received",
      attachments: [{ fileName: "logo.png", isInline: true }, { fileName: "offer.pdf" }],
    })
    const logo = await upload("logo.png", {}, ANNA, workspaceId)
    const offer = await upload("offer.pdf", {}, ANNA, workspaceId)
    const put = (attachmentId: string, fileId: string) =>
      mail.attachFile(db, workspaceId, attachmentId, { fileId, mimeType: null, sizeBytes: 10 })
    expect(await put(attachments[0]!.id, logo.id)).toBe(true)
    expect(await put(attachments[1]!.id, offer.id)).toBe(true)
    // A webhook that comes twice does not replace it.
    expect(await put(attachments[1]!.id, logo.id)).toBe(false)

    const stranger = { visibleTo: BEN }
    const seen = await repository.search(db, { workspaceId, ...stranger })
    expect(seen.data.map((file) => [file.fileName, file.attachedTo?.name])).toEqual([
      ["offer.pdf", "Hello"],
    ])
    expect((await repository.findVisible(db, workspaceId, logo.id, stranger))?.id).toBe(logo.id)

    // Somebody hangs it on a company: now it is one of the files of that company.
    const [company] = await admin`INSERT INTO companies (workspace_id, name)
      VALUES (${workspaceId}, 'Logo Ltd') RETURNING id`
    const subject = { subjectType: "company", subjectId: company!.id as string }
    await repository.update(db, workspaceId, logo.id, subject)
    const onCompany = await repository.search(db, { workspaceId, ...subject })
    expect(onCompany.data.map((file) => file.id)).toEqual([logo.id])
  })

  test("a file chosen for an email is nobody else's before that email is stored", async () => {
    const workspaceId = randomUUID()
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${workspaceId}, 'D', ${workspaceId})`
    const choose = async (fileName: string) => {
      const input = { fileName, sizeBytes: 10, storageKey: `${workspaceId}/x/${fileName}` }
      const options = { limitBytes: null, discardAfter: LATER }
      const started = await repository.reserveUpload(db, workspaceId, input, ANNA, options)
      return (await repository.confirmUpload(db, workspaceId, started!.id, LATER))!
    }
    const removable = async () => {
      const due = new Date(LATER.getTime() + 1)
      const found = await repository.listRemovable(db, "unfinished-uploads", due)
      return found.filter((file) => file.workspaceId === workspaceId).map(({ id }) => id)
    }
    const [sent, takenOut, forgotten] = [
      await choose("offer.pdf"),
      await choose("salaries.xlsx"),
      await choose("terms.pdf"),
    ]
    expect(sent.status).toBe("draft")
    for (const visibleTo of [null, ANNA, BEN]) {
      expect((await repository.search(db, { workspaceId, visibleTo })).data).toEqual([])
      expect(await repository.findVisible(db, workspaceId, sent.id, { visibleTo })).toBeNull()
    }
    expect(await repository.findUpload(db, workspaceId, sent.id, BEN)).toBeNull()
    expect((await repository.findUpload(db, workspaceId, sent.id, ANNA))?.status).toBe("draft")
    expect(await repository.update(db, workspaceId, sent.id, { description: "x" })).toBeNull()
    expect(await repository.setDeleted(db, workspaceId, sent.id, true)).toBe(false)
    expect(await repository.usedBytes(db, workspaceId)).toBe(30)

    const mail = createEmailRepository()
    const thread = await mail.createThread(db, workspaceId, {
      normalizedSubject: "offer",
      participantKey: "ada@example.org",
    })
    const attachment = { fileName: "offer.pdf", fileId: sent.id, sizeBytes: 10 }
    const email = {
      threadId: thread.id,
      subject: "Offer",
      direction: "outbound",
      status: "queued",
      attachments: [attachment],
    } as const
    // An email that cannot be stored changes nothing.
    await expect(
      db.transaction(async (tx) => {
        await mail.createMessage(tx, workspaceId, { ...email, attachments: [attachment] }, ANNA)
        throw new Error("the line broke")
      }),
    ).rejects.toThrow("the line broke")
    expect((await repository.findUpload(db, workspaceId, sent.id, ANNA))?.status).toBe("draft")

    await mail.createMessage(db, workspaceId, { ...email, attachments: [attachment] }, ANNA)
    const seen = await repository.search(db, { workspaceId, visibleTo: BEN })
    expect(seen.data.map((file) => [file.fileName, file.attachedTo?.name])).toEqual([
      ["offer.pdf", "Offer"],
    ])
    expect(await repository.giveUp(db, workspaceId, sent.id, LATER)).toBe(false)

    expect(await repository.giveUp(db, workspaceId, takenOut.id, LATER)).toBe(true)
    expect(await repository.usedBytes(db, workspaceId)).toBe(20)
    expect((await removable()).sort()).toEqual([takenOut.id, forgotten.id].sort())

    // Taken back while its email was being stored: that email does not go out without it.
    const late = { fileName: "salaries.xlsx", fileId: takenOut.id, sizeBytes: 10 }
    await expect(
      db.transaction((tx) =>
        mail.createMessage(tx, workspaceId, { ...email, attachments: [attachment, late] }, ANNA),
      ),
    ).rejects.toThrow("file not found")
    const [stored] = await admin`
      SELECT count(*)::int AS emails FROM email_messages WHERE workspace_id = ${workspaceId}`
    expect(stored?.emails).toBe(1)
  })
})
