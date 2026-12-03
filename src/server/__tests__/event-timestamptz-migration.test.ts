/**
 * @jest-environment node
 *
 * Migration 0049 (#270): production has the Event and Board date columns as
 * `timestamp without time zone` (changed outside the migrations), while the
 * migrations and the schema declare `timestamptz`. The migration converts a
 * production-shaped database and leaves a migration-built one alone. Each test
 * gets its own throwaway database brought to the state of migration 0048.
 */
import postgres from "postgres"

import { createMigrationDb, type MigrationDb } from "./helpers/migration-db"

const MIGRATION = "0049_event_timestamps_timestamptz"
const PREVIOUS = "0048_events_timezone"

const COLUMNS = [
  ["bingoscape-next_events", "start_date"],
  ["bingoscape-next_events", "end_date"],
  ["bingoscape-next_events", "registration_deadline"],
  ["bingoscape-next_bingos", "scheduled_unlock_date"],
] as const

let mig: MigrationDb
let sql: postgres.Sql

beforeEach(async () => {
  mig = await createMigrationDb()
  sql = mig.sql
  await mig.applyThrough(PREVIOUS)
})

afterEach(async () => {
  await mig.close()
})

/** Turns the four columns back into what production has. */
async function makeProductionShaped() {
  for (const [table, column] of COLUMNS) {
    await sql.unsafe(
      `ALTER TABLE "${table}" ALTER COLUMN "${column}" SET DATA TYPE timestamp USING "${column}" AT TIME ZONE 'UTC'`
    )
  }
}

async function columnTypes() {
  const rows = await sql<
    { table_name: string; column_name: string; data_type: string }[]
  >`
    SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('bingoscape-next_events', 'bingoscape-next_bingos')
      AND column_name IN ('start_date', 'end_date', 'registration_deadline', 'scheduled_unlock_date')
    ORDER BY table_name, column_name`
  return rows.map((r) => `${r.table_name}.${r.column_name}: ${r.data_type}`)
}

/**
 * One Event with a Board, all four dates set; values are UTC wall-clock times.
 * They go in as text so Postgres parses them: postgres-js would run a
 * timestamp parameter through `new Date()`, i.e. in the machine's local zone.
 */
async function seed(dates: {
  start: string
  end: string
  deadline: string
  unlock: string
}) {
  const [user] = await sql<{ id: string }[]>`
    INSERT INTO "bingoscape-next_user" (name) VALUES ('player') RETURNING id`
  const [event] = await sql<{ id: string }[]>`
    INSERT INTO "bingoscape-next_events" (name, start_date, end_date, registration_deadline, creator_id)
    VALUES ('Event', ${dates.start}::text::timestamp, ${dates.end}::text::timestamp,
            ${dates.deadline}::text::timestamp, ${user!.id})
    RETURNING id`
  const [board] = await sql<{ id: string }[]>`
    INSERT INTO "bingoscape-next_bingos" (event_id, title, rows, columns, codephrase, scheduled_unlock_date)
    VALUES (${event!.id}, 'Board', 5, 5, 'phrase', ${dates.unlock}::text::timestamp)
    RETURNING id`
  return { eventId: event!.id, boardId: board!.id }
}

/** The four dates as UTC instants (ISO strings), whatever the column type. */
async function instants(ids: { eventId: string; boardId: string }) {
  const [row] = await sql<
    { start: string; end: string; deadline: string; unlock: string }[]
  >`
    SELECT
      to_char(e.start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS start,
      to_char(e.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS end,
      to_char(e.registration_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS deadline,
      to_char(b.scheduled_unlock_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS unlock
    FROM "bingoscape-next_events" e
    JOIN "bingoscape-next_bingos" b ON b.event_id = e.id
    WHERE e.id = ${ids.eventId} AND b.id = ${ids.boardId}`
  return row
}

describe("migration 0049", () => {
  it("converts a production-shaped database to timestamptz and keeps every instant", async () => {
    await makeProductionShaped()
    // Production stores UTC wall-clock times without an offset.
    const ids = await seed({
      start: "2026-07-05 12:00:00",
      end: "2026-07-12 18:30:00",
      deadline: "2026-07-04 23:59:00",
      unlock: "2026-07-06 00:00:00",
    })

    await mig.apply(MIGRATION)

    expect(await columnTypes()).toEqual([
      "bingoscape-next_bingos.scheduled_unlock_date: timestamp with time zone",
      "bingoscape-next_events.end_date: timestamp with time zone",
      "bingoscape-next_events.registration_deadline: timestamp with time zone",
      "bingoscape-next_events.start_date: timestamp with time zone",
    ])
    expect(await instants(ids)).toEqual({
      start: "2026-07-05T12:00:00Z",
      end: "2026-07-12T18:30:00Z",
      deadline: "2026-07-04T23:59:00Z",
      unlock: "2026-07-06T00:00:00Z",
    })
  })

  it("leaves a database built from the migrations (already timestamptz) unchanged", async () => {
    const ids = await seed({
      start: "2026-07-05 12:00:00",
      end: "2026-07-12 18:30:00",
      deadline: "2026-07-04 23:59:00",
      unlock: "2026-07-06 00:00:00",
    })

    await mig.apply(MIGRATION)

    expect(await columnTypes()).toEqual([
      "bingoscape-next_bingos.scheduled_unlock_date: timestamp with time zone",
      "bingoscape-next_events.end_date: timestamp with time zone",
      "bingoscape-next_events.registration_deadline: timestamp with time zone",
      "bingoscape-next_events.start_date: timestamp with time zone",
    ])
    expect(await instants(ids)).toEqual({
      start: "2026-07-05T12:00:00Z",
      end: "2026-07-12T18:30:00Z",
      deadline: "2026-07-04T23:59:00Z",
      unlock: "2026-07-06T00:00:00Z",
    })
  })
})
