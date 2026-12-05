/**
 * @jest-environment node
 *
 * The migrator's prepare-database command (#279): resets the test environment
 * database only when every guard holds, then migrates, then seeds after a
 * reset. Runs against its own PostgreSQL container: the guard requires the
 * database name `bingoscape_test`, which is also the name of the shared Jest
 * database, and wiping that one would break the other test files.
 */
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql"
import postgres from "postgres"

import {
  prepareDatabase,
  type PrepareDatabaseEnv,
} from "@/server/db/prepare-database"
import { runRbacVerification, violations } from "@/server/authz/verification"
import { seedTestDatabase } from "../../../scripts/seed-test-database"
import { migrationTags } from "./helpers/migration-db"

jest.setTimeout(120_000)

const RESET: PrepareDatabaseEnv = { ALLOW_DB_RESET: "1", RESET_DB: "1" }

let container: StartedPostgreSqlContainer
let testUrl: string
let otherUrl: string

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:18-alpine")
    .withDatabase("bingoscape_test")
    .start()
  testUrl = container.getConnectionUri()
  otherUrl = await createDatabase("bingoscape_staging")
  // Every test starts from migrated databases, whichever runs first.
  await run(testUrl, {})
  await run(otherUrl, {})
})

afterAll(async () => {
  await container.stop()
})

const silent = { info: () => undefined, warn: () => undefined }

async function run(databaseUrl: string, env: PrepareDatabaseEnv) {
  return prepareDatabase({
    databaseUrl,
    env,
    logger: silent,
    seed: seedTestDatabase,
  })
}

/** Creates an empty database in the container and returns its URL. */
async function createDatabase(name: string): Promise<string> {
  await withSql(testUrl, (sql) => sql.unsafe(`CREATE DATABASE "${name}"`))
  const url = new URL(testUrl)
  url.pathname = `/${name}`
  return url.toString()
}

async function withSql<T>(url: string, fn: (sql: postgres.Sql) => Promise<T>) {
  const sql = postgres(url, { max: 1, onnotice: () => undefined })
  try {
    return await fn(sql)
  } finally {
    await sql.end()
  }
}

async function appliedMigrations(url: string): Promise<number> {
  return withSql(url, async (sql) => {
    const [row] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`
    return row!.n
  })
}

/** Adds a row the app never creates, so a wipe is visible. */
async function plantMarker(url: string) {
  await withSql(url, async (sql) => {
    await sql`
      INSERT INTO "bingoscape-next_user" (id, name, email)
      VALUES ('00000000-0000-4000-8000-00000000beef', 'Marker', 'marker@example.invalid')
      ON CONFLICT (id) DO NOTHING`
  })
}

async function markerExists(url: string): Promise<boolean> {
  return withSql(url, async (sql) => {
    const rows = await sql`
      SELECT 1 FROM "bingoscape-next_user" WHERE id = '00000000-0000-4000-8000-00000000beef'`
    return rows.length > 0
  })
}

describe("prepareDatabase", () => {
  it("migrates an empty database without resetting it", async () => {
    const emptyUrl = await createDatabase("bingoscape_empty")

    const result = await run(emptyUrl, {})

    expect(result).toEqual({ reset: false })
    expect(await appliedMigrations(emptyUrl)).toBe(migrationTags().length)
  })

  it.each<[string, PrepareDatabaseEnv]>([
    ["no reset variables", {}],
    ["only RESET_DB", { RESET_DB: "1" }],
    ["only ALLOW_DB_RESET", { ALLOW_DB_RESET: "1" }],
    ["RESET_DB=0", { ALLOW_DB_RESET: "1", RESET_DB: "0" }],
    ["ALLOW_DB_RESET=true", { ALLOW_DB_RESET: "true", RESET_DB: "1" }],
  ])("keeps the data with %s", async (_, env) => {
    await plantMarker(testUrl)

    const result = await run(testUrl, env)

    expect(result).toEqual({ reset: false })
    expect(await markerExists(testUrl)).toBe(true)
    expect(await appliedMigrations(testUrl)).toBe(migrationTags().length)
  })

  it("keeps the data of a database not named bingoscape_test, even with both flags", async () => {
    const warnings: string[] = []
    await plantMarker(otherUrl)

    const result = await prepareDatabase({
      databaseUrl: otherUrl,
      env: RESET,
      logger: { info: () => undefined, warn: (m) => warnings.push(m) },
    })

    expect(result).toEqual({ reset: false })
    expect(await markerExists(otherUrl)).toBe(true)
    expect(warnings.join("\n")).toContain("bingoscape_staging")
  })

  it("wipes, migrates and seeds bingoscape_test when every guard holds", async () => {
    await plantMarker(testUrl)
    const seed = jest.fn(async () => undefined)

    const result = await prepareDatabase({
      databaseUrl: testUrl,
      env: RESET,
      logger: silent,
      seed,
    })

    expect(result).toEqual({ reset: true })
    expect(await markerExists(testUrl)).toBe(false)
    expect(await appliedMigrations(testUrl)).toBe(migrationTags().length)
    expect(seed).toHaveBeenCalledTimes(1)
  })

  it("does not seed without a reset", async () => {
    const seed = jest.fn(async () => undefined)

    await prepareDatabase({
      databaseUrl: testUrl,
      env: {},
      logger: silent,
      seed,
    })

    expect(seed).not.toHaveBeenCalled()
  })

  it("resets twice in a row", async () => {
    expect(await run(testUrl, RESET)).toEqual({ reset: true })
    expect(await run(testUrl, RESET)).toEqual({ reset: true })
    expect(await appliedMigrations(testUrl)).toBe(migrationTags().length)
  })

  it("recovers a database left behind by another branch's migrations", async () => {
    await withSql(testUrl, async (sql) => {
      await sql`CREATE TABLE "bingoscape-next_other_branch" (id text PRIMARY KEY)`
      await sql`
        INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
        VALUES ('from-another-branch', 9999999999999)`
    })

    expect(await run(testUrl, RESET)).toEqual({ reset: true })

    expect(await appliedMigrations(testUrl)).toBe(migrationTags().length)
    const leftovers = await withSql(
      testUrl,
      (sql) => sql`
      SELECT 1 FROM information_schema.tables
      WHERE table_name = 'bingoscape-next_other_branch'`
    )
    expect(leftovers).toHaveLength(0)
  })

  it("says how to recover when the seed fails after a reset", async () => {
    const warnings: string[] = []
    await expect(
      prepareDatabase({
        databaseUrl: testUrl,
        env: RESET,
        logger: { info: () => undefined, warn: (m) => warnings.push(m) },
        seed: async () => {
          throw new Error("seed broke")
        },
      })
    ).rejects.toThrow("seed broke")
    expect(warnings.join("\n")).toContain(
      "deploying again, with the reset ticked"
    )

    // Leave a seeded database behind, as the other tests found it.
    expect(await run(testUrl, RESET)).toEqual({ reset: true })
  })
})

describe("the test environment seed", () => {
  async function counts(url: string) {
    return withSql(url, async (sql) => {
      const [row] = await sql<
        {
          clans: number
          events: number
          boards: number
          tiles: number
          teams: number
          team_members: number
        }[]
      >`
        SELECT
          (SELECT count(*)::int FROM "bingoscape-next_clans") AS clans,
          (SELECT count(*)::int FROM "bingoscape-next_events") AS events,
          (SELECT count(*)::int FROM "bingoscape-next_bingos") AS boards,
          (SELECT count(*)::int FROM "bingoscape-next_tiles") AS tiles,
          (SELECT count(*)::int FROM "bingoscape-next_teams") AS teams,
          (SELECT count(*)::int FROM "bingoscape-next_team_members") AS team_members`
      return row!
    })
  }

  it("fills a reset database with a Clan, an Event, a Board of Tiles and Teams", async () => {
    await run(testUrl, RESET)

    expect(await counts(testUrl)).toEqual({
      clans: 1,
      events: 1,
      boards: 1,
      tiles: 25,
      teams: 2,
      team_members: 4,
    })
    const [board] = await withSql(
      testUrl,
      (sql) => sql<
        {
          rows: number
          columns: number
          tiles: number
          event_clan: string | null
        }[]
      >`
      SELECT b.rows, b.columns,
             (SELECT count(*)::int FROM "bingoscape-next_tiles" t WHERE t.bingo_id = b.id) AS tiles,
             e.clan_id AS event_clan
      FROM "bingoscape-next_bingos" b
      JOIN "bingoscape-next_events" e ON e.id = b.event_id`
    )
    expect(board).toMatchObject({ rows: 5, columns: 5, tiles: 25 })
    expect(board!.event_clan).not.toBeNull()
  })

  it("passes every RBAC verification check (owners are admins, Team members are participants, the ledger matches)", async () => {
    await run(testUrl, RESET)

    const results = await withSql(testUrl, (sql) =>
      runRbacVerification(
        async (query) =>
          [...(await sql.unsafe(query))] as Record<string, unknown>[]
      )
    )
    expect(violations(results, "error")).toEqual([])
  })

  it("creates no account anyone can sign in with", async () => {
    await run(testUrl, RESET)

    const signInable = await withSql(
      testUrl,
      (sql) => sql`
      SELECT u.id FROM "bingoscape-next_user" u
      WHERE u.email IS NOT NULL OR u.password IS NOT NULL
         OR EXISTS (SELECT 1 FROM "bingoscape-next_account" a WHERE a.user_id = u.id)
         OR EXISTS (SELECT 1 FROM "bingoscape-next_auth_account" a WHERE a.user_id = u.id)`
    )
    expect(signInable).toEqual([])
  })

  it("leaves exactly one copy after two resets in a row", async () => {
    await run(testUrl, RESET)
    await run(testUrl, RESET)

    expect((await counts(testUrl)).events).toBe(1)
  })

  it("seeds nothing when the database is not reset", async () => {
    await run(otherUrl, RESET)

    expect(await counts(otherUrl)).toMatchObject({ clans: 0, events: 0 })
  })
})
