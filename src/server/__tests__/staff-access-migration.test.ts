/**
 * @jest-environment node
 *
 * Migration 0047 (staff access, #268) applied to a real Postgres database
 * brought to the state of migration 0046. Each test gets its own throwaway
 * database.
 */
import postgres from "postgres"

import { createMigrationDb, type MigrationDb } from "./helpers/migration-db"

const MIGRATION = "0047_staff_access"
const PREVIOUS = "0046_better_auth_expand"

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

async function seed() {
  const [user] = await sql<{ id: string }[]>`
    INSERT INTO "bingoscape-next_user" (name) VALUES ('player') RETURNING id`
  const [event] = await sql<{ id: string }[]>`
    INSERT INTO "bingoscape-next_events" (name, start_date, end_date, creator_id)
    VALUES ('Event', now(), now() + interval '1 day', ${user!.id})
    RETURNING id`
  const [participant] = await sql<{ id: string }[]>`
    INSERT INTO "bingoscape-next_event_participants" (event_id, user_id, role)
    VALUES (${event!.id}, ${user!.id}, 'participant')
    RETURNING id`
  return {
    userId: user!.id,
    eventId: event!.id,
    participantId: participant!.id,
  }
}

describe("migration 0047", () => {
  it("keeps existing memberships as ordinary ones", async () => {
    const f = await seed()
    await mig.apply(MIGRATION)

    const rows = await sql`
      SELECT role, elevated_by_super_admin_at, previous_role
      FROM "bingoscape-next_event_participants" WHERE id = ${f.participantId}`
    expect(rows).toEqual([
      {
        role: "participant",
        elevated_by_super_admin_at: null,
        previous_role: null,
      },
    ])
  })

  it("allows Event-level notifications without a Tile and a Team", async () => {
    const f = await seed()
    await mig.apply(MIGRATION)

    await expect(sql`
      INSERT INTO "bingoscape-next_notifications" (user_id, event_id, message)
      VALUES (${f.userId}, ${f.eventId}, 'staff access')`).resolves.toBeDefined()
  })

  it("refuses a previous role without staff access, or an admin one", async () => {
    const f = await seed()
    await mig.apply(MIGRATION)

    await expect(sql`
      UPDATE "bingoscape-next_event_participants"
      SET previous_role = 'participant' WHERE id = ${f.participantId}`).rejects.toThrow(
      /event_participants_staff_access_check/
    )
    await expect(sql`
      UPDATE "bingoscape-next_event_participants"
      SET role = 'admin', previous_role = 'admin', elevated_by_super_admin_at = now()
      WHERE id = ${f.participantId}`).rejects.toThrow(
      /event_participants_staff_access_check/
    )
    await expect(sql`
      UPDATE "bingoscape-next_event_participants"
      SET role = 'admin', previous_role = 'participant', elevated_by_super_admin_at = now()
      WHERE id = ${f.participantId}`).resolves.toBeDefined()
  })

  it("leaves the same columns as `drizzle-kit push` of the schema", async () => {
    await mig.apply(MIGRATION)
    const tables = [
      "bingoscape-next_event_participants",
      "bingoscape-next_notifications",
    ]
    const columns = async (client: postgres.Sql) =>
      (
        await client<{ c: string }[]>`
          SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable AS c
          FROM information_schema.columns WHERE table_name IN ${client(tables)} ORDER BY 1`
      ).map((x) => x.c)
    const pushed = postgres(process.env.DATABASE_URL!, { max: 1 })
    try {
      expect(await columns(sql)).toEqual(await columns(pushed))
    } finally {
      await pushed.end()
    }
  })
})
