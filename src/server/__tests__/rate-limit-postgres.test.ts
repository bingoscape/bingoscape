/**
 * @jest-environment node
 *
 * The PostgreSQL-backed rate limit store: counters every app instance shares
 * (the RuneLite routes use it, see `RATE_LIMITS[...].shared`).
 */
import { nanoid } from "nanoid"

import { PostgresRateLimitStore } from "@/server/rate-limit-postgres"

/** A minute boundary, so the window starts exactly at it. */
const T0 = 60_000 * 16_666_667

describe("PostgresRateLimitStore", () => {
  const store = new PostgresRateLimitStore()
  const key = () => `test:${nanoid()}`

  it("allows up to the limit in a window, then blocks with Retry-After", async () => {
    const k = key()
    const t0 = T0
    expect(await store.hit(k, 2, 60_000, t0)).toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    })
    expect((await store.hit(k, 2, 60_000, t0 + 1_000)).allowed).toBe(true)
    // The window started at t0 (aligned to the minute): 59 s are left.
    expect(await store.hit(k, 2, 60_000, t0 + 1_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 59,
    })
  })

  it("starts a fresh budget in the next window", async () => {
    const k = key()
    const t0 = T0
    await store.hit(k, 1, 60_000, t0)
    expect((await store.hit(k, 1, 60_000, t0 + 10)).allowed).toBe(false)
    expect((await store.hit(k, 1, 60_000, t0 + 60_000)).allowed).toBe(true)
  })

  it("keeps keys apart", async () => {
    const a = key()
    const b = key()
    const t0 = T0
    await store.hit(a, 1, 60_000, t0)
    expect((await store.hit(a, 1, 60_000, t0)).allowed).toBe(false)
    expect((await store.hit(b, 1, 60_000, t0)).allowed).toBe(true)
  })

  it("does not count blocked requests, so retrying does not extend the ban", async () => {
    const k = key()
    const t0 = T0
    await store.hit(k, 1, 60_000, t0)
    for (let i = 1; i < 5; i++) {
      expect((await store.hit(k, 1, 60_000, t0 + i)).allowed).toBe(false)
    }
    expect((await store.hit(k, 1, 60_000, t0 + 60_000)).allowed).toBe(true)
    expect((await store.hit(k, 1, 60_000, t0 + 60_001)).allowed).toBe(false)
  })

  it("counts concurrent hits exactly (no lost updates)", async () => {
    const k = key()
    const t0 = T0
    const results = await Promise.all(
      Array.from({ length: 20 }, () => store.hit(k, 7, 60_000, t0))
    )
    expect(results.filter((r) => r.allowed)).toHaveLength(7)
  })

  it("is shared: a second store instance sees the same counters", async () => {
    const k = key()
    const t0 = T0
    await store.hit(k, 1, 60_000, t0)
    const other = new PostgresRateLimitStore()
    expect((await other.hit(k, 1, 60_000, t0)).allowed).toBe(false)
  })
})
