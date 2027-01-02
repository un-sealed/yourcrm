import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api"
import postgres from "postgres"
import * as schema from "../schema"
import {
  createMigratedDatabase,
  createScratchDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "./scratch-database"

/**
 * The migrations are written by hand, and the Drizzle schema is written by
 * hand next to them. These tests build one database from each and let
 * Postgres compare the two, so a column or index that exists on one side only
 * fails here instead of in production.
 */

/** Every object as `name -> definition`, in the words of Postgres itself. */
const CATALOG = {
  columns: `
    SELECT c.relname || '.' || a.attname AS name,
           format_type(a.atttypid, a.atttypmod)
             || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
             || COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') AS definition
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
      AND c.relnamespace = 'public'::regnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relname <> 'schema_migrations'`,
  indexes: `
    SELECT indexname AS name, indexdef AS definition
    FROM pg_indexes WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
      AND indexname NOT IN (SELECT conname FROM pg_constraint WHERE contype = 'x')`,
  // Without their names: Drizzle and Postgres name foreign keys differently.
  // EXCLUDE constraints (contype 'x') are left out, Drizzle cannot describe them.
  constraints: `
    SELECT conrelid::regclass || ' ' || pg_get_constraintdef(oid) AS name, '' AS definition
    FROM pg_constraint
    WHERE connamespace = 'public'::regnamespace AND conrelid <> 0 AND contype <> 'x'
      AND conrelid::regclass::text <> 'schema_migrations'`,
}

describe.skipIf(!TEST_DATABASE_URL)("database schema (integration)", () => {
  let fromMigrations: ScratchDatabase
  let fromCode: ScratchDatabase
  let migrated: postgres.Sql
  let generated: postgres.Sql

  beforeAll(async () => {
    fromMigrations = await createMigratedDatabase()
    fromCode = await createScratchDatabase()
    migrated = postgres(fromMigrations.url, { max: 1, onnotice: () => {} })
    generated = postgres(fromCode.url, { max: 1, onnotice: () => {} })
    await generated`CREATE EXTENSION vector`
    await generated`CREATE EXTENSION pg_trgm`
    const statements = await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson({ ...schema }),
    )
    for (const statement of statements) await generated.unsafe(statement)
  }, 60_000)

  afterAll(async () => {
    await migrated?.end({ timeout: 5 })
    await generated?.end({ timeout: 5 })
    await fromMigrations?.drop()
    await fromCode?.drop()
  })

  async function differences(what: keyof typeof CATALOG): Promise<string[]> {
    const read = async (sql: postgres.Sql) =>
      new Map(
        (await sql.unsafe<{ name: string; definition: string }[]>(CATALOG[what])).map((row) => [
          row.name,
          row.definition,
        ]),
      )
    const [inMigrations, inCode] = [await read(migrated), await read(generated)]
    expect(inMigrations.size).toBeGreaterThan(100)
    const found: string[] = []
    for (const [name, definition] of inMigrations) {
      const other = inCode.get(name)
      if (other === undefined) found.push(`only in the migrations: ${name} ${definition}`)
      else if (other !== definition) found.push(`${name}: ${definition} / in code: ${other}`)
    }
    for (const [name, definition] of inCode) {
      if (!inMigrations.has(name)) found.push(`only in the code: ${name} ${definition}`)
    }
    return found
  }

  test("columns are the same in the code and in the migrations", async () => {
    expect(await differences("columns")).toEqual([])
  })

  test("indexes are the same in the code and in the migrations", async () => {
    expect(await differences("indexes")).toEqual([])
  })

  test("keys are the same, and every check in the code exists in the database", async () => {
    // Most CHECK constraints are written in SQL only; the code does not need them.
    const found = (await differences("constraints")).filter(
      (line) => !/^only in the migrations: \S+ CHECK /.test(line),
    )
    expect(found).toEqual([])
  })

  test("every foreign key has an index, so deleting a parent never scans the child table", async () => {
    const missing = await migrated`
      SELECT c.conrelid::regclass || ' (' || a.attname || ')' AS key
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid AND i.indisvalid AND i.indkey[0] = c.conkey[1]
          -- A partial index serves the key only if it leaves out nothing but NULLs.
          AND (i.indpred IS NULL
            OR pg_get_expr(i.indpred, i.indrelid) = format('(%I IS NOT NULL)', a.attname)))
      ORDER BY 1`
    expect(missing.map((row) => row.key)).toEqual([])
  })

  test("no index is half built and no constraint is unchecked", async () => {
    const indexes = await migrated`
      SELECT indexrelid::regclass::text AS name FROM pg_index WHERE NOT indisvalid`
    const constraints = await migrated`
      SELECT conname AS name FROM pg_constraint WHERE NOT convalidated`
    expect([...indexes, ...constraints].map((row) => row.name)).toEqual([])
  })
})
