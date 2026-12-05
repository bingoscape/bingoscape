/**
 * Entry point of the migrator image (#279): reset (test environment only),
 * migrate, seed. See src/server/db/prepare-database.ts for the guards.
 *
 * The Dockerfile bundles this with esbuild; locally:
 *   npx esbuild scripts/prepare-database.ts --bundle --platform=node \
 *     --format=esm --packages=external --outfile=.backfill/prepare-database.mjs
 *   DATABASE_URL=... node .backfill/prepare-database.mjs
 */
import { prepareDatabase } from "../src/server/db/prepare-database"
import { seedTestDatabase } from "./seed-test-database"

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error("[prepare-database] DATABASE_URL is not set")
  process.exit(1)
}

prepareDatabase({
  databaseUrl,
  env: {
    ALLOW_DB_RESET: process.env.ALLOW_DB_RESET,
    RESET_DB: process.env.RESET_DB,
  },
  seed: seedTestDatabase,
}).catch((error: unknown) => {
  console.error("[prepare-database] Failed:", error)
  process.exit(1)
})
