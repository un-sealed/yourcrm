import { createHash } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

/**
 * The pure half of the migration runner (`migrate.ts`): reading the files,
 * fingerprinting them, splitting them into statements and comparing them
 * with what a database says it has applied. No connection is opened here.
 */

export type MigrationFile = {
  filename: string
  content: string
  /** SHA-256 of the content, see `migrationChecksum`. */
  checksum: string
  /**
   * True (the default): the whole file runs in one transaction. False when
   * the file carries `-- migrate:no-transaction`: its statements run one by
   * one, which `CREATE INDEX CONCURRENTLY` requires.
   */
  transactional: boolean
}

/** One row of `schema_migrations`. */
export type AppliedMigration = {
  filename: string
  /** Null for files applied before checksums were recorded. */
  checksum: string | null
  appliedAt: Date | null
}

export type MigrationPlan = {
  /** In this release, not in the database: to be applied, in this order. */
  pending: MigrationFile[]
  /** Applied before checksums existed: the file's checksum is stored now. */
  unverified: MigrationFile[]
  /** Applied, and the file is different today. Always an error. */
  edited: MigrationFile[]
  /** In the database, not in this release (an older release is running). */
  unknown: string[]
}

const NO_TRANSACTION = /^--[ \t]*migrate:no-transaction[ \t]*$/m

/**
 * Fingerprint of a migration. Line endings and a byte-order mark are
 * ignored, so a Windows checkout of the same file is the same migration.
 */
export function migrationChecksum(content: string): string {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n")
  return createHash("sha256").update(normalized, "utf8").digest("hex")
}

export function toMigrationFile(filename: string, content: string): MigrationFile {
  return {
    filename,
    content,
    checksum: migrationChecksum(content),
    transactional: !NO_TRANSACTION.test(content),
  }
}

/** Every `.sql` file of a folder, in the order they are applied. */
export async function readMigrationFiles(dir: string): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort()
  return Promise.all(
    names.map(async (name) => toMigrationFile(name, await readFile(join(dir, name), "utf8"))),
  )
}

export function planMigrations(
  files: readonly MigrationFile[],
  applied: readonly AppliedMigration[],
): MigrationPlan {
  const rows = new Map(applied.map((row) => [row.filename, row]))
  const known = new Set(files.map((file) => file.filename))
  const plan: MigrationPlan = {
    pending: [],
    unverified: [],
    edited: [],
    unknown: applied.map((row) => row.filename).filter((name) => !known.has(name)),
  }
  for (const file of files) {
    const row = rows.get(file.filename)
    if (!row) plan.pending.push(file)
    else if (row.checksum === null) plan.unverified.push(file)
    else if (row.checksum !== file.checksum) plan.edited.push(file)
  }
  return plan
}

export type SqlStatement = {
  text: string
  /** 1-based line of the statement's first character, for error messages. */
  line: number
}

/**
 * Split a SQL file into statements the way `psql` does: a `;` ends a
 * statement unless it sits in a string, a quoted name, a comment or a
 * `$$ ... $$` body. Only files marked `-- migrate:no-transaction` go through
 * this; the others are sent to the server whole. (SQL-standard `BEGIN
 * ATOMIC` function bodies are not understood: write such a body as `$$`.)
 */
export function splitSqlStatements(source: string): SqlStatement[] {
  const statements: SqlStatement[] = []
  let index = 0
  /** Where the current statement's first real character is, or -1. */
  let start = -1

  const finish = (end: number) => {
    if (start === -1) return
    const text = source.slice(start, end).trim()
    if (text !== "") {
      statements.push({ text, line: source.slice(0, start).split("\n").length })
    }
    start = -1
  }

  while (index < source.length) {
    const rest = source.slice(index, index + 2)
    if (rest === "--") {
      const newline = source.indexOf("\n", index)
      index = newline === -1 ? source.length : newline + 1
      continue
    }
    if (rest === "/*") {
      index = endOfBlockComment(source, index)
      continue
    }
    const char = source[index] ?? ""
    if (char === ";") {
      finish(index)
      index += 1
      continue
    }
    if (start === -1 && !/\s/.test(char)) start = index
    if (char === "'") {
      index = endOfQuoted(source, index, "'", isEscapeString(source, index))
    } else if (char === '"') {
      index = endOfQuoted(source, index, '"', false)
    } else if (char === "$" && !/[\w$]/.test(source[index - 1] ?? "")) {
      index = endOfDollarQuoted(source, index)
    } else {
      index += 1
    }
  }
  finish(source.length)
  return statements
}

/** Block comments nest in Postgres. */
function endOfBlockComment(source: string, from: number): number {
  let depth = 0
  let index = from
  while (index < source.length) {
    const pair = source.slice(index, index + 2)
    if (pair === "/*") {
      depth += 1
      index += 2
    } else if (pair === "*/") {
      depth -= 1
      index += 2
      if (depth === 0) return index
    } else {
      index += 1
    }
  }
  return source.length
}

/** `E'...'` strings use backslash escapes, plain ones do not. */
function isEscapeString(source: string, quote: number): boolean {
  return /[eE]/.test(source[quote - 1] ?? "") && !/[\w$]/.test(source[quote - 2] ?? "")
}

/** A doubled quote stands for the quote itself. */
function endOfQuoted(source: string, from: number, quote: string, backslash: boolean): number {
  let index = from + 1
  while (index < source.length) {
    const char = source[index]
    if (backslash && char === "\\") index += 2
    else if (char !== quote) index += 1
    else if (source[index + 1] === quote) index += 2
    else return index + 1
  }
  return source.length
}

function endOfDollarQuoted(source: string, from: number): number {
  const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(source.slice(from, from + 70))?.[0]
  if (tag === undefined) return from + 1
  const end = source.indexOf(tag, from + tag.length)
  return end === -1 ? source.length : end + tag.length
}

/**
 * Name of the index a `CREATE INDEX CONCURRENTLY IF NOT EXISTS` statement
 * builds. An interrupted build leaves an unusable index under that name
 * which `IF NOT EXISTS` would then accept as done, so the runner looks for
 * one and removes it first.
 */
export function concurrentIndexName(statement: string): string | null {
  const match =
    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS\s+"?([A-Za-z_][A-Za-z0-9_$]*)"?/i.exec(
      statement,
    )
  return match?.[1] ?? null
}
