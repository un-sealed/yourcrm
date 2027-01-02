/**
 * Grant, revoke or list SYSTEM ADMINS — the people who run the software
 * itself (AI provider, other installation-wide settings), as opposed to
 * workspace owners/admins. Command line only until the admin website exists.
 *
 * Usage (root):
 *   bun run system-admin:grant you@example.com
 *   bun run system-admin:revoke you@example.com
 *   bun run system-admin:list
 */
import postgres from "postgres"

async function main(): Promise<void> {
  const [command, email] = process.argv.slice(2)
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is required")
  const sql = postgres(url, { max: 1 })
  try {
    if (command === "list") {
      const rows = await sql`
        SELECT email, name FROM users
        WHERE system_role = 'system_admin' AND deleted_at IS NULL ORDER BY email`
      console.log(
        rows.length === 0 ? "No system admins." : rows.map((r) => `  ${r.email}`).join("\n"),
      )
      return
    }
    if ((command !== "grant" && command !== "revoke") || !email) {
      throw new Error("usage: system-admin.ts grant|revoke <email> | list")
    }
    const role = command === "grant" ? "system_admin" : null
    const rows = await sql`
      UPDATE users SET system_role = ${role}, updated_at = NOW()
      WHERE lower(email) = lower(${email}) AND deleted_at IS NULL
      RETURNING email`
    if (rows.length === 0) throw new Error(`No user with email ${email}`)
    console.log(
      command === "grant"
        ? `${email} is now a system admin (takes effect on their next request).`
        : `${email} is no longer a system admin.`,
    )
  } finally {
    await sql.end()
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
