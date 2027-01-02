import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { scanTableUses } from "./testing/tenant-scan"

/**
 * Every statement in this package has to name the workspace it works in.
 *
 * An id alone is not enough, even when the code around it has just checked
 * the record: that check is one refactoring away from being skipped, and then
 * customers read or change each other's data. So the database is asked for
 * "this id in this workspace", always.
 *
 * The statements below cannot do that, each group for the reason it states.
 * When this test fails, add the workspace to the WHERE (or to the JOIN).
 * Extend the list only for a statement that belongs to one of these groups.
 */
const WITHOUT_WORKSPACE: { because: string; statements: string[] }[] = [
  {
    because: `The caller presents a secret that only they have (the hash of a random token, or the
      token itself), and no workspace is known before the row is found. The row names it.`,
    statements: [
      "repositories/api-webhooks-repository.ts findApiKeyByRawKey: join users",
      "repositories/api-webhooks-repository.ts findApiKeyByRawKey: select publicApiKeys",
      "repositories/marketing-repository.ts findByToken: select marketingConsents",
      "repositories/marketing-repository.ts unsubscribeByToken: update marketingConsents",
      "repositories/portal-repository.ts consumeMagicLink: update portalSessions",
      "repositories/portal-repository.ts findActiveSession: select portalSessions",
      "schema/accounts.ts acceptInvitation: update workspaceInvites",
      "schema/accounts.ts findAccountToken: select accountTokens",
      "schema/auth.ts findSessionByTokenHash: select sessions",
      "schema/auth.ts revokeSessionByTokenHash: update sessions",
    ],
  },
  {
    because: `A public page: the visitor has no session, and the row is published for everybody.
      Only published forms and active booking links are found.`,
    statements: [
      "repositories/booking-links-repository.ts findActiveBySlug: select bookingLinks",
      "repositories/forms-repository.ts findPublicByToken: select forms",
      "repositories/forms-repository.ts findPublishedById: select forms",
    ],
  },
  {
    because: `A provider calls our webhook with nothing but the connection's random id. The
      connection is not used for anything before the signature over the body is verified.`,
    statements: [
      "repositories/integrations-repository.ts findConnectionForWebhook: select integrationConnections",
    ],
  },
  {
    because: `Login. A person has one account for all their workspaces, and which ones they belong to
      is the answer, not the question. Everything is keyed by the person's own id or address.`,
    statements: [
      "repositories/portal-repository.ts findActiveIdentitiesByEmail: select portalIdentities",
      "schema/accounts.ts acceptInvitation: update users",
      "schema/accounts.ts changeEmailWithToken: update users",
      "schema/accounts.ts claimAccountToken: update accountTokens",
      "schema/accounts.ts confirmEmailWithToken: update users",
      "schema/accounts.ts countTokenAttempt: update accountTokens",
      "schema/accounts.ts holdPassword: select credentials",
      "schema/accounts.ts resetPasswordWithToken: update users",
      "schema/auth.ts findUserByEmail: select users",
      "schema/auth.ts findUserById: select users",
      "schema/auth.ts getCredential: select credentials",
      "schema/auth.ts listMembershipsForUser: select memberships",
      "schema/auth.ts revokeUserSessions: update sessions",
      "schema/auth.ts touchLastLogin: update users",
      "schema/auth.ts upsertCredential: upsert credentials",
    ],
  },
  {
    because: `The id comes from the session that was just found by its token, not from the request.`,
    statements: ["schema/auth.ts touchSession: update sessions"],
  },
  {
    because: `Somebody's own account, the same in every workspace. The person's id comes from their
      session (or from the account a link was made for), never from the request.`,
    statements: [
      "schema/accounts.ts auditAccountChange: select memberships",
      "schema/accounts.ts closeAccountTokens: update accountTokens",
      "schema/accounts.ts confirmTwoStep: update userTwoStep",
      "schema/accounts.ts countRecoveryCodes: select userRecoveryCodes",
      "schema/accounts.ts findLastWorkspaceId: select sessions",
      "schema/accounts.ts findOpenAccountToken: select accountTokens",
      "schema/accounts.ts findTwoStep: select userTwoStep",
      "schema/accounts.ts issueAccountToken: delete accountTokens",
      "schema/accounts.ts issueAccountToken: select users",
      "schema/accounts.ts listUsableSessions: select sessions",
      "schema/accounts.ts removeTwoStep: delete userRecoveryCodes",
      "schema/accounts.ts removeTwoStep: delete userTwoStep",
      "schema/accounts.ts replaceRecoveryCodes: delete userRecoveryCodes",
      "schema/accounts.ts revokeOtherSessions: update sessions",
      "schema/accounts.ts revokeSession: update sessions",
      "schema/accounts.ts setSessionWorkspace: update sessions",
      "schema/accounts.ts startTwoStep: upsert userTwoStep",
      "schema/accounts.ts updateUserName: update users",
      "schema/accounts.ts useRecoveryCode: update userRecoveryCodes",
      "schema/accounts.ts useTwoStepStep: update userTwoStep",
    ],
  },
  {
    because: `Signup asks whether an address for a new workspace is still free. Only the id comes back.`,
    statements: ["schema/auth.ts findWorkspaceBySlug: select workspaces"],
  },
  {
    because: `Accounts belong to no workspace. They are joined to memberships that are limited to it,
      so only the workspace's own members are returned.`,
    statements: [
      "repositories/active-member.ts findActiveMemberRole: join users",
      "repositories/active-member.ts findActiveMemberRoles: join users",
      "repositories/settings-repository.ts findMember: join users",
      "repositories/settings-repository.ts isActiveMemberEmail: join users",
      "repositories/settings-repository.ts listMembers: join users",
      "repositories/teams-repository.ts listMembers: join users",
      "schema/accounts.ts findInvitationByTokenHash: join users",
    ],
  },
  {
    because: `The name of whoever made a change, next to audit rows that are limited to the workspace.
      It may be somebody who has left since, so there is no membership to join through.`,
    statements: [
      "repositories/compliance-repository.ts findById: join users",
      "repositories/compliance-repository.ts list: join users",
    ],
  },
  {
    because: `One table for the whole installation, without a workspace column: the AI connection that
      serves every customer (system admins only) and the catalogue of marketplace apps.`,
    statements: [
      "repositories/ai-connections-repository.ts findActiveWithKey: select aiConnections",
      "repositories/ai-connections-repository.ts findById: select aiConnections",
      "repositories/ai-connections-repository.ts findWithKey: select aiConnections",
      "repositories/ai-connections-repository.ts list: select aiConnections",
      "repositories/ai-connections-repository.ts setActive: update aiConnections",
      "repositories/ai-connections-repository.ts softDelete: update aiConnections",
      "repositories/ai-connections-repository.ts update: update aiConnections",
      "repositories/marketplace-repository.ts findAppById: select marketplaceApps",
      "repositories/marketplace-repository.ts findAppByKey: select marketplaceApps",
      "repositories/marketplace-repository.ts listApps: select marketplaceApps",
    ],
  },
  {
    because: `The background worker looks after the unfinished work of every workspace at once. Nobody
      asks for these rows and nobody is shown them: the worker puts each into the queue of its own
      workspace, and what runs then is limited to that workspace again.`,
    statements: [
      "repositories/api-webhooks-repository.ts listInterruptedDeliveries: select webhookDeliveries",
      "repositories/api-webhooks-repository.ts requeueStaleDeliveries: select webhookDeliveries",
      "repositories/api-webhooks-repository.ts requeueStaleDeliveries: update webhookDeliveries",
      "repositories/automation-repository.ts requeueStaleRuns: select workflowRuns",
      "repositories/automation-repository.ts requeueStaleRuns: update workflowRuns",
      "repositories/event-outbox-repository.ts listWaiting: select eventOutbox",
      "repositories/event-outbox-repository.ts remove: delete eventOutbox",
    ],
  },
  {
    because: `The clean-up job works through the files of every workspace. It gets ids and storage keys,
      and each removal names the workspace of its file again.`,
    statements: ["repositories/files-repository.ts listRemovable: select files"],
  },
  {
    because: `Recovery after a crash. Nobody asked: a job looks in every workspace for AI work whose
      process died. Only ids come back, each with its workspace, and the work is then done there.`,
    statements: [
      "repositories/ai-agents-repository.ts listStuckRuns: select aiAgentRuns",
      "repositories/conversation-intelligence-repository.ts listStuckAnalyses: select conversationAnalyses",
    ],
  },
  {
    because: `The workspace is part of the key that is inserted and that the conflict is found on, so
      the statement can only reach the caller's own row.`,
    statements: [
      "repositories/ai-usage-repository.ts addTokens: upsert aiUsage",
      "repositories/ai-usage-repository.ts countRequest: upsert aiUsage",
      "repositories/ai-usage-repository.ts countRequest: sql aiUsage.windowStartedAt",
    ],
  },
  {
    because: `Part of a larger statement that is limited: the position of a page's cursor (its
      \`within\` is the caller's workspace condition), and the merge of the inbox channels, each of
      which was limited when it was selected.`,
    statements: [
      "repositories/keyset.ts atCursor: sql id.table",
      "repositories/unified-inbox-repository.ts runStream: sql cte(channel)",
    ],
  },
]

describe("tenant isolation", () => {
  const source = new URL(".", import.meta.url).pathname
  const files = ["repositories", "schema"].flatMap((directory) =>
    readdirSync(source + directory)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .map((file) => `${directory}/${file}`),
  )
  const uses = files.flatMap((file) =>
    scanTableUses(file, readFileSync(source + file, "utf8")).map((use) => ({ ...use, file })),
  )
  const expected = new Set(WITHOUT_WORKSPACE.flatMap((group) => group.statements))

  test("every statement is limited to a workspace, or listed above with the reason", () => {
    const unexpected = uses
      .filter((use) => !use.scoped && !expected.has(`${use.file} ${use.key}`))
      .map((use) => `${use.file}:${use.line} ${use.key}`)
    expect(unexpected).toEqual([])
    // A scanner that finds nothing would pass too.
    expect(uses.length).toBeGreaterThan(300)
  })

  test("the list names nothing that is gone or has a workspace by now", () => {
    const unscoped = new Set(
      uses.filter((use) => !use.scoped).map((use) => `${use.file} ${use.key}`),
    )
    expect([...expected].filter((statement) => !unscoped.has(statement))).toEqual([])
  })
})

describe("tenant isolation/scanner", () => {
  const unscoped = (source: string) =>
    scanTableUses("example.ts", source)
      .filter((use) => !use.scoped)
      .map((use) => use.key)

  test("reports a statement that trusts an id", () => {
    const source = `
      async function rename(db, workspaceId, id) {
        await db.update(deals).set({ name }).where(eq(deals.id, id))
        await db.delete(tasks).where(eq(tasks.id, id))
        return db.select().from(people).where(and(eq(people.id, id), isNull(people.deletedAt)))
      }`
    expect(unscoped(source)).toEqual([
      "rename: update deals",
      "rename: delete tasks",
      "rename: select people",
    ])
  })

  test("reports a statement without any condition", () => {
    expect(unscoped("const all = (db) => db.select().from(deals)")).toEqual(["all: select deals"])
    expect(unscoped("const wipe = (db) => db.delete(deals)")).toEqual(["wipe: delete deals"])
  })

  test("accepts the workspace written directly, in a constant, pushed later or in a helper", () => {
    const source = `
      const scope = (table, id) => and(eq(table.workspaceId, id), isNull(table.deletedAt))
      const own = (columns, id) => eq(columns.workspaceId, id)
      function list(db, workspaceId) {
        const inWorkspace = eq(deals.workspaceId, workspaceId)
        const conditions = [isNull(tasks.deletedAt)]
        conditions.push(eq(tasks.workspaceId, workspaceId))
        db.select().from(people).where(eq(people.workspaceId, workspaceId))
        db.select().from(deals).where(and(inWorkspace, isNull(deals.deletedAt)))
        db.select().from(tasks).where(and(...conditions))
        db.select().from(leads).where(scope(leads, workspaceId))
        db.select().from(files).where(own({ workspaceId: files.workspaceId }, workspaceId))
      }`
    expect(scanTableUses("example.ts", source)).toHaveLength(5)
    expect(unscoped(source)).toEqual([])
  })

  test("does not accept a column that is compared with itself", () => {
    const list = (db: string) => `const list = (db, workspaceId) => ${db}`
    expect(
      unscoped(list("db.select().from(deals).where(eq(deals.workspaceId, deals.workspaceId))")),
    ).toEqual(["list: select deals"])
  })

  test("sees through a cast of the table", () => {
    const find = (where: string) =>
      `const find = (db, table, workspaceId, id) =>
        db.select().from(table as PgTable).where(${where})`
    expect(unscoped(find("eq(table.id, id)"))).toEqual(["find: select table"])
    expect(unscoped(find("and(eq(table.id, id), eq(table.workspaceId, workspaceId))"))).toEqual([])
  })

  test("does not take another function's or another table's condition for this one's", () => {
    const source = `
      function good(db, workspaceId) {
        const conditions = [eq(deals.workspaceId, workspaceId)]
        return db.select().from(deals).where(and(...conditions))
      }
      function bad(db, id) {
        const conditions = [eq(deals.id, id)]
        return db.select().from(deals).where(and(...conditions))
      }
      function passedIn(db, conditions) {
        return db.select().from(deals).where(and(...conditions))
      }
      function otherTable(db, workspaceId, id) {
        return db.select().from(deals).where(and(eq(people.workspaceId, workspaceId), eq(deals.id, id)))
      }`
    expect(unscoped(source)).toEqual([
      "bad: select deals",
      "passedIn: select deals",
      "otherTable: select deals",
    ])
  })

  test("does not count the workspace that is only given to the page cursor", () => {
    const list = (where: string) => `
      function list(db, workspaceId, cursor) {
        const inWorkspace = eq(deals.workspaceId, workspaceId)
        const page = keyset({ by: [deals.createdAt], id: deals.id, cursor, within: inWorkspace })
        const conditions = [isNull(deals.deletedAt)]
        conditions.push(settingsKeysetCondition(deals.createdAt, deals.id, cursor, inWorkspace))
        return db.select().from(deals).where(${where}).orderBy(...page.orderBy)
      }`
    expect(unscoped(list("and(isNull(deals.deletedAt), page.after)"))).toEqual([
      "list: select deals",
    ])
    expect(unscoped(list("and(...conditions)"))).toEqual(["list: select deals"])
    expect(unscoped(list("and(inWorkspace, page.after)"))).toEqual([])
  })

  test("reports a joined table that is not limited itself", () => {
    const join = (on: string) => `
      const recent = (db, workspaceId) =>
        db.select().from(deals).leftJoin(companies, ${on}).where(eq(deals.workspaceId, workspaceId))`
    expect(unscoped(join("eq(companies.id, deals.companyId)"))).toEqual(["recent: join companies"])
    const both =
      "and(eq(companies.id, deals.companyId), eq(companies.workspaceId, deals.workspaceId))"
    expect(unscoped(join(both))).toEqual([])
  })

  test("reads written SQL, and knows an upsert by its target", () => {
    const source = [
      "const a = (db) => db.execute(sql`UPDATE deals SET name = ${n} WHERE id = ${id}`)",
      "const b = (db) => db.execute(sql`SELECT 1 FROM deals d WHERE d.workspace_id = ${w}`)",
      "const c = (db) => db.insert(tags).values(v).onConflictDoUpdate({ target: tags.name, set })",
      "const d = (db) => db.insert(tags).values(v).onConflictDoUpdate({ target: [tags.workspaceId, tags.name], set })",
    ].join("\n")
    expect(unscoped(source)).toEqual(["a: sql deals", "c: upsert tags"])
  })
})
