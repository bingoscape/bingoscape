/**
 * Sliding-window rate limiting.
 *
 * `InMemoryRateLimitStore` keeps its counters in process memory: they reset on
 * restart and are not shared between instances. Policies marked `shared`
 * (`@/lib/rate-limit-policies`) use the PostgreSQL store of
 * `@/server/rate-limit-postgres` instead.
 */
export interface RateLimitResult {
  allowed: boolean
  /** Seconds until a request would be allowed again (0 when allowed) */
  retryAfterSeconds: number
}

/**
 * Where hit counters live. `hit` records one request for `key` and answers
 * whether it is within `limit` requests per `windowMs`. A blocked request is
 * not recorded, so a client that keeps retrying does not extend its own ban.
 * The result may be a promise so a networked store fits the same interface.
 */
export interface RateLimitStore {
  hit(
    key: string,
    limit: number,
    windowMs: number,
    now?: number
  ): RateLimitResult | Promise<RateLimitResult>
}

/** Per-process store: a sliding window of hit timestamps per key. */
export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly hits = new Map<string, { times: number[]; windowMs: number }>()

  hit(
    key: string,
    limit: number,
    windowMs: number,
    now: number = Date.now()
  ): RateLimitResult {
    const windowStart = now - windowMs
    const recent = (this.hits.get(key)?.times ?? []).filter(
      (t) => t > windowStart
    )

    if (recent.length >= limit) {
      this.hits.set(key, { times: recent, windowMs })
      const retryMs = recent[0]! + windowMs - now
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
      }
    }

    recent.push(now)
    this.hits.set(key, { times: recent, windowMs })

    // Opportunistic cleanup to bound memory: drop keys whose own window has
    // fully passed.
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits) {
        if (v.times.every((t) => t <= now - v.windowMs)) this.hits.delete(k)
      }
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }
}

/** A synchronous limiter bound to its own in-memory store. */
export function createRateLimiter(limit: number, windowMs: number) {
  const store = new InMemoryRateLimitStore()
  return function check(key: string, now: number = Date.now()): RateLimitResult {
    return store.hit(key, limit, windowMs, now)
  }
}
