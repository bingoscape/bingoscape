import "server-only"

import { lt, sql } from "drizzle-orm"

import type { RateLimitResult, RateLimitStore } from "@/lib/rate-limit"
import { db } from "@/server/db"
import { rateLimitCounters } from "@/server/db/schema"

/** Roughly one hit in this many also deletes rows of windows that are over. */
const SWEEP_EVERY = 500

/**
 * A `RateLimitStore` in PostgreSQL, so every app instance (and a restarted
 * one) shares the counters. Fixed windows aligned to the window length: one
 * atomic upsert per hit, no lost updates under concurrency. A blocked request
 * is not counted. A fixed window lets a client spend up to twice the limit
 * across a window boundary; that is fine for abuse protection.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  async hit(
    key: string,
    limit: number,
    windowMs: number,
    now: number = Date.now()
  ): Promise<RateLimitResult> {
    const windowStart = Math.floor(now / windowMs) * windowMs
    const expiresAt = new Date(windowStart + windowMs)
    const t = rateLimitCounters
    // Same window: count one more unless the limit is reached. A newer
    // window: start again at 1. `allowed` is decided from the row before and
    // after the update in the same statement.
    const rows = await db
      .insert(t)
      .values({ key, windowStart, count: 1, expiresAt })
      .onConflictDoUpdate({
        target: t.key,
        set: {
          count: sql`case
            when ${t.windowStart} = excluded.window_start
              then least(${t.count} + 1, ${limit + 1})
            else 1 end`,
          windowStart: sql`excluded.window_start`,
          expiresAt: sql`excluded.expires_at`,
        },
      })
      .returning({ count: t.count })
    const count = rows[0]?.count ?? 1

    if (Math.random() * SWEEP_EVERY < 1) {
      void db
        .delete(t)
        .where(lt(t.expiresAt, new Date(now)))
        .catch(() => undefined)
    }

    if (count <= limit) return { allowed: true, retryAfterSeconds: 0 }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((windowStart + windowMs - now) / 1000)
      ),
    }
  }
}
