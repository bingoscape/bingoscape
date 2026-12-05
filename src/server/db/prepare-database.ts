/**
 * The migrator's command (#279): reset the database if every guard allows it,
 * run the migrations, then seed if the database was reset.
 *
 * Production and staging never set the reset variables, so there it only runs
 * the migrations, as `drizzle-kit migrate` did before. Only the test
 * environment (`test.bingoscape.org`) can be reset, and only when all of these
 * hold:
 *   - ALLOW_DB_RESET=1, set only on the test environment's Coolify resource
 *   - RESET_DB=1, set by the deploy-test job for this deploy
 *   - the connected database is named `bingoscape_test`
 *
 * Kept free of `@/` imports and of `@/env`: the migrator image bundles it with
 * esbuild and runs it without Next.js.
 */
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import postgres from "postgres"

/** The only database name a reset is allowed on. */
export const RESETTABLE_DATABASE = "bingoscape_test"

export interface PrepareDatabaseEnv {
  ALLOW_DB_RESET?: string
  RESET_DB?: string
}

export interface PrepareDatabaseLogger {
  info: (message: string) => void
  warn: (message: string) => void
}

/** Fills a freshly reset and migrated database. */
export type Seed = (sql: postgres.Sql) => Promise<void>

export interface PrepareDatabaseOptions {
  databaseUrl: string
  env: PrepareDatabaseEnv
  /** Defaults to `drizzle`, relative to the working directory. */
  migrationsFolder?: string
  /**
   * Runs after a reset. The migrator passes the test environment's seed
   * (scripts/seed-test-database.ts, outside src/ like every seeding script:
   * it writes memberships directly, see the membership write gate).
   */
  seed?: Seed
  logger?: PrepareDatabaseLogger
}

export interface PrepareDatabaseResult {
  reset: boolean
}

const consoleLogger: PrepareDatabaseLogger = {
  info: (m) => console.log(`[prepare-database] ${m}`),
  warn: (m) => console.warn(`[prepare-database] WARNING: ${m}`),
}

const noSeed: Seed = async () => undefined

const AFTER_RESET_FAILURE =
  "The migrations or the seed failed after the reset: the database was wiped and is now empty or half migrated. " +
  "Fix it by deploying again, with the reset ticked, a branch whose migrations work."

export async function prepareDatabase({
  databaseUrl,
  env,
  migrationsFolder = "drizzle",
  seed = noSeed,
  logger = consoleLogger,
}: PrepareDatabaseOptions): Promise<PrepareDatabaseResult> {
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => undefined })
  try {
    const reset = await resetIfAllowed(sql, env, logger)

    try {
      logger.info("Running migrations")
      await migrate(drizzle(sql), { migrationsFolder })

      if (reset) {
        logger.info("Seeding")
        await seed(sql)
      }
    } catch (error) {
      // The reset has already been committed: the database stays empty (or
      // half migrated) until a later deploy succeeds.
      if (reset) logger.warn(AFTER_RESET_FAILURE)
      throw error
    }
    logger.info("Done")
    return { reset }
  } finally {
    await sql.end()
  }
}

async function resetIfAllowed(
  sql: postgres.Sql,
  env: PrepareDatabaseEnv,
  logger: PrepareDatabaseLogger
): Promise<boolean> {
  if (env.RESET_DB !== "1") return false

  if (env.ALLOW_DB_RESET !== "1") {
    logger.warn(
      "RESET_DB=1 but ALLOW_DB_RESET is not 1 on this environment: not resetting."
    )
    return false
  }

  const [row] = await sql<{ name: string }[]>`SELECT current_database() AS name`
  if (row?.name !== RESETTABLE_DATABASE) {
    logger.warn(
      `RESET_DB=1 but the database is "${row?.name}", not "${RESETTABLE_DATABASE}": not resetting.`
    )
    return false
  }

  logger.info(`Resetting database "${RESETTABLE_DATABASE}"`)
  // The app's tables, types and functions live in `public`; drizzle keeps its
  // migration journal in `drizzle`. Dropping both lets every migration run
  // again from scratch, whatever another branch left behind.
  await sql.begin(async (tx) => {
    await tx.unsafe(`DROP SCHEMA IF EXISTS drizzle CASCADE`)
    await tx.unsafe(`DROP SCHEMA IF EXISTS public CASCADE`)
    await tx.unsafe(`CREATE SCHEMA public`)
    await tx.unsafe(`GRANT USAGE ON SCHEMA public TO PUBLIC`)
  })
  logger.info(
    `Database "${RESETTABLE_DATABASE}" wiped. If the migrations or the seed fail now, it stays empty: deploy again, with the reset ticked, a branch whose migrations work.`
  )
  return true
}
