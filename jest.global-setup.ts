import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from "@testcontainers/postgresql"
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import postgres from "postgres"

declare global {
  var __JEST_DB_CONTAINER__: StartedPostgreSqlContainer
}

export default async function globalSetup() {
  console.log("Starting Jest PostgreSQL container...")
  // Every test file opens its own connection pool (up to 10 connections) and
  // jest workers outlive their files, so with many files and cores the default
  // 100 connections run out ("too many clients already").
  const container = await new PostgreSqlContainer("postgres:18-alpine")
    .withDatabase("bingoscape_test")
    .withCommand(["postgres", "-c", "max_connections=500"])
    .start()

  const dbUrl = container.getConnectionUri()
  process.env.DATABASE_URL = dbUrl
  process.env.SKIP_ENV_VALIDATION = "1"
  // Shared rate limits count in memory, so test files do not share counters
  // through the database (the PostgreSQL store has its own test).
  process.env.RATE_LIMIT_STORE = "memory"

  console.log(`Jest Database started at ${dbUrl}`)

  // Built from the migration files, like production, so a schema change
  // without a migration fails the tests instead of passing on a pushed schema.
  console.log("Running database migrations...")
  const migrationClient = postgres(dbUrl, { max: 1, onnotice: () => undefined })
  await migrate(drizzle(migrationClient), { migrationsFolder: "drizzle" })
  await migrationClient.end()

  // Store globally to stop them in teardown
  globalThis.__JEST_DB_CONTAINER__ = container
}
