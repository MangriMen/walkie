// Periodic cleanup of the Node relay. Dead links (no close ever arrives), sockets that never join, readers that do
// not read: terminated, so ghosts cannot fill a room or keep it from being wiped (`close` then runs as for any
// drop). Daily counts of gone rooms are forgotten after their day. Every 10 minutes the counters go to the log.
import { type Limits, isStale } from '../../relay-core/src/limits.ts'
import type { Rooms } from './rooms.ts'

/** Counters only: no keys, rooms or addresses in the log. */
export interface Stats {
  connects: number
  refused: number
  idle: number
}
export const newStats = (): Stats => ({ connects: 0, refused: 0, idle: 0 })

const MAX_BUFFERED = 1 << 20 // a reader this far behind is dropped
const STATS_MS = 10 * 60 * 1000

export function startReaper(rooms: Rooms, limits: Limits, stats: Stats, openSockets: () => number) {
  const sweepMs = Math.min(30000, Math.max(250, limits.unjoinedMs / 2))

  setInterval(() => {
    const now = Date.now()

    for (const r of rooms.values()) {
      for (const c of r.conns) {
        if (
          isStale(
            { joined: c.att.joined, lastFrame: c.last, unjoinedSince: c.since },
            now,
            limits,
          ) ||
          c.ws.bufferedAmount > MAX_BUFFERED
        ) {
          stats.idle++
          c.ws.terminate()
        }
      }
    }

    rooms.pruneDays(now)
  }, sweepMs).unref()

  setInterval(() => {
    console.log(
      `stats: open=${openSockets()} rooms=${rooms.size} connects=${stats.connects} refused=${stats.refused} idle=${stats.idle}`,
    )

    Object.assign(stats, newStats())
  }, STATS_MS).unref()
}
