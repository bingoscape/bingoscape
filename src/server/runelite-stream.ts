import "server-only"

import { and, eq, inArray } from "drizzle-orm"
import postgres from "postgres"

import { env } from "@/env"
import { formatSseFrame, SSE_HEARTBEAT } from "@/lib/draft/sse"
import { logger } from "@/lib/logger"
import {
  encodeFeedCursor,
  fetchTeamFeed,
  type FeedCursor,
} from "@/lib/runelite-feed"
import {
  RUNELITE_NOTIFY_CHANNEL,
  RUNELITE_STREAM_EVENTS,
  parseRuneliteNotify,
  type RuneliteByeReason,
} from "@/lib/runelite-stream"
import { db } from "@/server/db"
import { bingos, teams } from "@/server/db/schema"

/**
 * The live team feed of the plugin (`/api/runelite/v1/stream`, protocol in
 * `@/lib/runelite-stream`). Built like the draft stream
 * (`@/server/draft/hub`, `@/server/draft/stream`): one LISTEN connection per
 * process fans notifications out to the open streams; a notification is only
 * a hint, the stream then reads the feed after its cursor
 * (`fetchTeamFeed`), so a lost or doubled notification costs nothing.
 *
 * The notifications come from database triggers (migration 0056) on
 * submissions, team tile submissions, tiles and bingos, so every code path
 * that changes them is covered.
 */

/** Tunable for tests; the defaults are what production runs with. */
export const runeliteStreamConfig = {
  /** Cap on one stream's lifetime: the client then reconnects. */
  maxLifetimeMs: 5 * 60_000,
  /** Random extra lifetime so a deploy's clients do not reconnect together. */
  lifetimeJitterMs: 30_000,
  heartbeatMs: 15_000,
  /**
   * The feed hides rows younger than 2 seconds (commit order); after a
   * notification the feed is read again once they are old enough.
   */
  settleMs: 2_500,
  /** Read the feed this often even without notifications. */
  safetyPollMs: 30_000,
  /** `retry:` hint for the client's reconnects. */
  retryMs: 5_000,
  /** A client this many chunks behind is dropped. */
  maxQueuedChunks: 100,
  /** Rows per feed read; more are read at once. */
  pageSize: 100,
}

/** Concurrent streams one user may hold (a few RuneLite clients). */
export const MAX_RUNELITE_STREAMS_PER_USER = 3

interface StreamHandle {
  userId: string
  teamIds: Set<string>
  bingoIds: Set<string>
  /** The team feed may have new rows. */
  wake: () => void
  /** A board of the user's team changed. */
  board: (bingoId: string) => void
  close: (reason: RuneliteByeReason) => void
}

interface HubState {
  sql: postgres.Sql | null
  listening: Promise<void> | null
  byTeam: Map<string, Set<StreamHandle>>
  byBingo: Map<string, Set<StreamHandle>>
  all: Set<StreamHandle>
  perUser: Map<string, number>
  sigtermInstalled: boolean
}

// Kept on globalThis so a dev server's module reloads do not leak connections.
const globalForHub = globalThis as unknown as { runeliteHub?: HubState }
const hub: HubState = (globalForHub.runeliteHub ??= {
  sql: null,
  listening: null,
  byTeam: new Map(),
  byBingo: new Map(),
  all: new Set(),
  perUser: new Map(),
  sigtermInstalled: false,
})

function onNotify(raw: string): void {
  const payload = parseRuneliteNotify(raw)
  if (!payload) return
  const { teamId, bingoId } = payload
  if (teamId) {
    for (const handle of [...(hub.byTeam.get(teamId) ?? [])]) handle.wake()
  }
  if (bingoId) {
    for (const handle of [...(hub.byBingo.get(bingoId) ?? [])]) {
      // A team-level change (a completion) concerns that team only.
      if (!teamId || handle.teamIds.has(teamId)) handle.board(bingoId)
    }
  }
}

function ensureListening(): Promise<void> {
  if (hub.listening) return hub.listening
  const sql = (hub.sql ??= postgres(env.DATABASE_URL, {
    max: 1,
    onnotice: () => undefined,
  }))
  let connected = false
  const listening = sql
    .listen(RUNELITE_NOTIFY_CHANNEL, onNotify, () => {
      if (connected) {
        logger.warn("RuneLite LISTEN connection restored; waking all streams")
        for (const handle of [...hub.all]) handle.wake()
      }
      connected = true
    })
    .then(() => undefined)
  hub.listening = listening
  listening.catch((error) => {
    logger.error({ error }, "RuneLite LISTEN connection failed")
    if (hub.listening === listening) hub.listening = null
  })
  return listening
}

function onSigterm(): void {
  hub.sigtermInstalled = false
  for (const handle of [...hub.all]) handle.close("shutdown")
}

function index(map: Map<string, Set<StreamHandle>>, keys: Set<string>, handle: StreamHandle) {
  for (const key of keys) {
    const set = map.get(key) ?? new Set()
    set.add(handle)
    map.set(key, set)
  }
}

function unindex(map: Map<string, Set<StreamHandle>>, keys: Set<string>, handle: StreamHandle) {
  for (const key of keys) {
    const set = map.get(key)
    if (!set) continue
    set.delete(handle)
    if (set.size === 0) map.delete(key)
  }
}

/** Registers a stream; null when the user holds too many. Resolves once LISTEN is active. */
async function subscribe(handle: StreamHandle): Promise<(() => void) | null> {
  if ((hub.perUser.get(handle.userId) ?? 0) >= MAX_RUNELITE_STREAMS_PER_USER) {
    return null
  }
  hub.perUser.set(handle.userId, (hub.perUser.get(handle.userId) ?? 0) + 1)
  hub.all.add(handle)
  index(hub.byTeam, handle.teamIds, handle)
  index(hub.byBingo, handle.bingoIds, handle)

  let released = false
  const unsubscribe = () => {
    if (released) return
    released = true
    hub.all.delete(handle)
    unindex(hub.byTeam, handle.teamIds, handle)
    unindex(hub.byBingo, handle.bingoIds, handle)
    const left = (hub.perUser.get(handle.userId) ?? 1) - 1
    if (left <= 0) hub.perUser.delete(handle.userId)
    else hub.perUser.set(handle.userId, left)
  }
  try {
    await ensureListening()
  } catch (error) {
    unsubscribe()
    throw error
  }
  if (!hub.sigtermInstalled) {
    hub.sigtermInstalled = true
    process.once("SIGTERM", onSigterm)
  }
  return unsubscribe
}

/** Open streams of this process (tests, diagnostics). */
export function openRuneliteStreamCount(): number {
  return hub.all.size
}

/** Closes all streams and the LISTEN connection (tests). */
export async function stopRuneliteStreamHub(): Promise<void> {
  for (const handle of [...hub.all]) handle.close("shutdown")
  if (hub.sigtermInstalled) {
    process.off("SIGTERM", onSigterm)
    hub.sigtermInstalled = false
  }
  const sql = hub.sql
  hub.sql = null
  hub.listening = null
  hub.byTeam.clear()
  hub.byBingo.clear()
  hub.all.clear()
  hub.perUser.clear()
  if (sql) await sql.end({ timeout: 1 })
}

/** The visible boards of the given teams' events: the ones `board` events are sent for. */
export async function getBingoIdsOfTeams(teamIds: string[]): Promise<string[]> {
  if (teamIds.length === 0) return []
  const rows = await db
    .select({ id: bingos.id })
    .from(bingos)
    .innerJoin(teams, eq(teams.eventId, bingos.eventId))
    .where(and(inArray(teams.id, teamIds), eq(bingos.visible, true)))
  return [...new Set(rows.map((r) => r.id))]
}

export interface OpenRuneliteStreamInput {
  userId: string
  /** The caller's own teams (`getCallerTeamIds`). */
  teamIds: string[]
  bingoIds: string[]
  /** Where the stream starts. */
  cursor: FeedCursor
  /** The client's position was too old; it starts over from `cursor`. */
  resync: boolean
  signal: AbortSignal
}

/** The event stream, or "limit" when the user holds too many streams. */
export async function openRuneliteStream(
  input: OpenRuneliteStreamInput
): Promise<ReadableStream<Uint8Array> | "limit"> {
  const config = runeliteStreamConfig
  const encoder = new TextEncoder()
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null
  let closed = false
  let started = false
  let draining = false
  let again = false
  let cursor = input.cursor
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let safetyPoll: ReturnType<typeof setInterval> | undefined
  let lifetime: ReturnType<typeof setTimeout> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  // Set once subscribed; `close` may run before that.
  const subscribed: { unsubscribe?: () => void } = {}

  const write = (text: string) => {
    if (closed || !controller) return
    try {
      controller.enqueue(encoder.encode(text))
      if ((controller.desiredSize ?? 0) < -config.maxQueuedChunks) close("error")
    } catch {
      close()
    }
  }

  const onAbort = () => close()

  function close(reason?: RuneliteByeReason) {
    if (closed) return
    if (reason) {
      write(formatSseFrame({ event: RUNELITE_STREAM_EVENTS.bye, data: { reason } }))
    }
    closed = true
    clearInterval(heartbeat)
    clearInterval(safetyPoll)
    clearTimeout(lifetime)
    clearTimeout(settle)
    subscribed.unsubscribe?.()
    input.signal.removeEventListener("abort", onAbort)
    try {
      controller?.close()
    } catch {
      // Already closed or cancelled by the client.
    }
  }

  // Reads are serialised; a wake during a read schedules one more.
  const drain = async () => {
    if (closed || !started) return
    if (draining) {
      again = true
      return
    }
    draining = true
    try {
      do {
        again = false
        let hasMore = true
        while (hasMore && !closed) {
          const page = await fetchTeamFeed({
            userId: input.userId,
            teamIds: input.teamIds,
            after: cursor,
            limit: config.pageSize,
          })
          cursor = page.cursor
          hasMore = page.hasMore
          if (page.drops.length > 0 || page.completions.length > 0) {
            write(
              formatSseFrame({
                id: encodeFeedCursor(cursor),
                event: RUNELITE_STREAM_EVENTS.feed,
                data: { drops: page.drops, completions: page.completions },
              })
            )
          }
        }
      } while (again && !closed)
    } catch (error) {
      logger.error({ error, userId: input.userId }, "Error reading the team feed for a stream")
      close("error")
    } finally {
      draining = false
    }
  }

  const handle: StreamHandle = {
    userId: input.userId,
    teamIds: new Set(input.teamIds),
    bingoIds: new Set(input.bingoIds),
    wake: () => {
      void drain()
      // New rows show once they settled; read again then (one pending at a time).
      settle ??= setTimeout(() => {
        settle = undefined
        void drain()
      }, config.settleMs)
    },
    board: (bingoId) =>
      write(formatSseFrame({ event: RUNELITE_STREAM_EVENTS.board, data: { bingoId } })),
    close,
  }

  const subscription = await subscribe(handle)
  if (!subscription) return "limit"
  subscribed.unsubscribe = subscription

  return new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
      started = true
      if (closed || input.signal.aborted) {
        close()
        return
      }
      input.signal.addEventListener("abort", onAbort, { once: true })
      write(formatSseFrame({ retry: config.retryMs }))
      write(
        formatSseFrame({
          id: encodeFeedCursor(cursor),
          event: RUNELITE_STREAM_EVENTS.ready,
          data: { resync: input.resync },
        })
      )
      heartbeat = setInterval(() => write(SSE_HEARTBEAT), config.heartbeatMs)
      safetyPoll = setInterval(() => void drain(), config.safetyPollMs)
      lifetime = setTimeout(
        () => close("cap"),
        config.maxLifetimeMs + Math.random() * config.lifetimeJitterMs
      )
      void drain()
    },
    cancel() {
      close()
    },
  })
}
