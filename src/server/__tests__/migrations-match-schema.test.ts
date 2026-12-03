/**
 * @jest-environment node
 *
 * A database built only from the migration files must have exactly the
 * columns the latest Drizzle snapshot (the schema) declares. Catches schema
 * changes whose migration SQL does not match the schema, like events.timezone
 * (#270). The CI step "Schema has a migration" covers the other direction
 * (schema.ts changed, no migration generated).
 */
import fs from "node:fs"
import path from "node:path"

import {
  createMigrationDb,
  migrationTags,
  type MigrationDb,
} from "./helpers/migration-db"

const META_DIR = path.resolve(__dirname, "../../../drizzle/meta")

interface SnapshotColumn {
  name: string
  type: string
  notNull: boolean
}

/** The snapshot's type names, spelled the way Postgres' format_type() spells them. */
function pgTypeName(drizzleType: string): string {
  if (drizzleType === "timestamp") return "timestamp without time zone"
  const varchar = /^varchar\((\d+)\)$/.exec(drizzleType)
  if (varchar) return `character varying(${varchar[1]})`
  return drizzleType
}

/** "table.column: type [not null]" for every column of the latest snapshot. */
function snapshotColumns(): string[] {
  const latest = migrationTags().at(-1)!.split("_")[0]
  const snapshot = JSON.parse(
    fs.readFileSync(path.join(META_DIR, `${latest}_snapshot.json`), "utf8")
  ) as {
    tables: Record<
      string,
      { name: string; columns: Record<string, SnapshotColumn> }
    >
  }
  return Object.values(snapshot.tables)
    .flatMap((table) =>
      Object.values(table.columns).map(
        (c) =>
          `${table.name}.${c.name}: ${pgTypeName(c.type)}${c.notNull ? " not null" : ""}`
      )
    )
    .sort()
}

let mig: MigrationDb

beforeAll(async () => {
  mig = await createMigrationDb()
  await mig.applyThrough(migrationTags().at(-1)!)
})

afterAll(async () => {
  await mig.close()
})

describe("the migrations", () => {
  it("produce exactly the columns of the schema", async () => {
    const rows = await mig.sql<{ column: string }[]>`
      SELECT c.relname || '.' || a.attname || ': ' || format_type(a.atttypid, a.atttypmod)
        || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END AS column
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'bingoscape-next_%'
        AND a.attnum > 0 AND NOT a.attisdropped`
    const migrated = rows.map((r) => r.column).sort()

    expect(migrated).toEqual(snapshotColumns())
  })
})
