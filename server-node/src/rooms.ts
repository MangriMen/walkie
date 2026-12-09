// Rooms of the Node relay, in memory: the registry, the sockets of each room, the timer that wipes an empty room,
// and the daily message counts, which outlive a wiped room (leave + join must not reset the daily limit).
import type { WebSocket } from 'ws'

import { EMPTY_TTL_MS, utcDay } from '../../relay-core/src/limits.ts'
import { type DayCount, MemoryStore } from '../../relay-core/src/memoryStore.ts'
import type { Att } from '../../relay-core/src/protocol.ts'

export interface Conn {
  ws: WebSocket
  att: Att
  last: number // ms of the last frame (the app pings every 10 s)
  since: number // ms since the socket is not in the room (opened, or left)
}

export interface RoomState {
  store: MemoryStore
  conns: Set<Conn>
  lastDrop: number
  timer?: ReturnType<typeof setTimeout>
}

export const joinedConns = (r: RoomState, except?: Conn) =>
  [...r.conns].filter(c => c !== except && c.att.joined)

/** A frame to one socket, if it is still open. */
export function sendJson(ws: WebSocket, o: unknown) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(o))
  }
}

export class Rooms {
  private map = new Map<string, RoomState>()
  private days = new Map<string, DayCount>() // room id -> messages today
  private history: number
  constructor(history: number) {
    this.history = history
  }

  get size() {
    return this.map.size
  }
  values() {
    return this.map.values()
  }
  get(id: string) {
    return this.map.get(id)
  }
  /** Whether `r` is still the live room `id` (not wiped meanwhile). */
  isLive(id: string, r: RoomState) {
    return this.map.get(id) === r
  }

  /** The room `id`, created with its daily count on first use. */
  open(id: string): RoomState {
    let r = this.map.get(id)

    if (!r) {
      let count = this.days.get(id)

      if (!count) {
        this.days.set(id, (count = { day: '', n: 0 }))
      }

      this.map.set(
        id,
        (r = { store: new MemoryStore(this.history, count), conns: new Set(), lastDrop: 0 }),
      )
    }

    return r
  }

  /** Somebody joined: the room is not wiped. */
  keep(r: RoomState) {
    clearTimeout(r.timer)
    r.timer = undefined
  }

  /** If nobody is joined: wipe the room now, or EMPTY_TTL_MS after the last drop. */
  afterEmpty(id: string, r: RoomState) {
    if (joinedConns(r).length) {
      return
    }

    clearTimeout(r.timer)
    const wait = r.lastDrop + EMPTY_TTL_MS - Date.now()

    if (wait <= 0) {
      this.wipeIfEmpty(id, r)
    } else {
      r.timer = setTimeout(() => this.wipeIfEmpty(id, r), wait) // somebody dropped a moment ago: they may come back
    }
  }

  /** A room with no sockets, no timer and no history was only opened: forget it at once. */
  forgetIfUnused(id: string, r: RoomState) {
    if (!r.conns.size && !r.timer && this.isLive(id, r) && !r.store.since(0, 1).length) {
      this.map.delete(id)
    }
  }

  /** Daily counts of rooms that are gone, from another day. */
  pruneDays(now: number) {
    const today = utcDay(now)

    for (const [id, d] of this.days) {
      if (d.day !== today && !this.map.has(id)) {
        this.days.delete(id)
      }
    }
  }

  private wipeIfEmpty(id: string, r: RoomState) {
    clearTimeout(r.timer)
    r.timer = undefined

    if (joinedConns(r).length || !this.isLive(id, r)) {
      return
    }

    this.map.delete(id)

    for (const c of r.conns) {
      c.ws.close(1001, 'room closed') // sockets that never joined must not keep a deleted room alive
    }
  }
}
