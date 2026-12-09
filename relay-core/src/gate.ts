// Admission, independent of the platform: who may open a connection (wrong-key throttle, per-IP rate and rooms,
// the daily cap) and how many messages an IP may still send today. Kept in memory; the Cloudflare Gate persists a
// snapshot. Shard selection and the room side of the message budget (needsSync, budgetAtt) are here too.
import { type KeyCheck, type Refusal, ipKey } from './entry.ts'
import { type Limits, utcDay } from './limits.ts'
import {
  type Att,
  CLOSE_BUSY,
  CLOSE_DENIED,
  ERR_DENIED,
  ERR_RELAY_FULL,
  ERR_TOO_MANY_CONNECTS,
  ERR_TOO_MANY_ROOMS,
} from './protocol.ts'

interface IpRecord {
  start: number
  n: number
  rooms: Set<string>
  fails: number
}

/** What the Cloudflare Gate keeps in storage: the day's aggregates and the blocks, not the 10-minute windows. */
export interface GateState {
  day: string
  total: number
  blocked: [string, number][] // ip key -> ms the block for guessed keys ends
  msgs: [string, number][] // ip key -> messages today (only IPs past MSG_STEP)
}

export const WINDOW_MS = 10 * 60 * 1000
export const KEY_FAILS_MAX = 10 // wrong access keys from one IP per window; then every attempt is refused
export const TRUSTED_FACTOR = 4 // per-IP limits for connections with a valid access key (people behind one NAT)
export const BLOCKED = 'too many attempts, wait a few minutes' // refused for guessing keys (CLOSE_BUSY)
export const MAX_TRACKED = 5000 // entries per map; beyond it the least useful ones are dropped (see trim)
export const TOTAL_STEP = 10 // the daily total is persisted every this many connections
export const MSG_STEP = 100 // an IP's message count is persisted every this many messages
export const PERSIST_MAX = 1000 // entries per list in a snapshot
export const BUDGET_SYNC = 20 // a room reports a socket's messages to the Gate every this many

/** The room adapter should report `pend` to the Gate now: enough piled up, or the budget it knows of is spent. */
export const needsSync = (a: Att) =>
  (a.pend ?? 0) > 0 && ((a.pend ?? 0) >= BUDGET_SYNC || (a.left ?? 1) <= 0)

/** The budget fields of a new connection's state: `left` messages today, nothing reported yet. */
export const budgetAtt = (left: number, now: number) => ({ left, pend: 0, day: utcDay(now) })

/** Which of `shards` Gate objects owns an IP (FNV-1a of its ip key): all its counters live in one place. */
export function gateShard(ip: string, shards: number): number {
  let h = 0x811c9dc5

  for (const ch of ipKey(ip)) {
    h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193)
  }

  return (h >>> 0) % shards
}

/** Keeps a map at most MAX_TRACKED: first drops what `cheap` says, then the oldest inserted, down to 3/4. */
function trim<V>(m: Map<string, V>, cheap: (v: V) => boolean) {
  if (m.size <= MAX_TRACKED) {
    return
  }

  for (const [k, v] of m) {
    if (cheap(v)) {
      m.delete(k)
    }
  }

  for (const k of m.keys()) {
    if (m.size <= (MAX_TRACKED * 3) / 4) {
      break
    }

    m.delete(k)
  }
}

const crossed = (before: number, after: number, step: number) =>
  Math.floor(after / step) > Math.floor(before / step)

/** Admission by connection: wrong-key throttle, per-IP rate, rooms per IP, a cap for the whole relay per day; and
 *  the per-IP daily message budget (rooms report messages with `spend`). IPs are counted by `ipKey` (IPv6 by /64).
 *  Every map is bounded by MAX_TRACKED. */
export class AdmissionGate {
  private ips = new Map<string, IpRecord>() // 10-minute windows, memory only
  private blocked = new Map<string, number>() // ip key -> ms the block for guessed keys ends
  private msgs = new Map<string, number>() // ip key -> messages on `day`
  day = ''
  total = 0
  /** A change worth persisting happened (a step crossed, a new block); whoever persists clears it. */
  dirty = false

  /** null = let in, otherwise the refusal. `key`: see keyCheck ('ok' relaxes the per-IP limits). */
  // oxlint-disable-next-line eslint/max-params -- the gate API (ip, ..., now, limits, key) is shared by both relays and their tests
  admit(
    ip: string,
    room: string,
    now: number,
    limits: Limits,
    key: KeyCheck = 'open',
  ): Refusal | null {
    const k = ipKey(ip)

    if ((this.blocked.get(k) ?? 0) > now) {
      return { message: BLOCKED, code: CLOSE_BUSY }
    }

    const rec = this.record(k, now)

    if (key === 'bad') {
      if (++rec.fails >= KEY_FAILS_MAX) {
        this.blocked.delete(k) // re-inserted last: trim drops the oldest blocks first
        this.blocked.set(k, rec.start + WINDOW_MS)
        trim(this.blocked, until => until <= now)
        this.dirty = true
      }

      return { message: ERR_DENIED, code: CLOSE_DENIED }
    }

    this.rollDay(now)

    if (this.total >= limits.dailyConnectCap) {
      return { message: ERR_RELAY_FULL, code: CLOSE_BUSY }
    }

    const f = key === 'ok' ? TRUSTED_FACTOR : 1

    if (rec.n >= limits.ipConnects10min * f) {
      return { message: ERR_TOO_MANY_CONNECTS, code: CLOSE_BUSY }
    }

    if (!rec.rooms.has(room) && rec.rooms.size >= limits.ipRooms10min * f) {
      return { message: ERR_TOO_MANY_ROOMS, code: CLOSE_BUSY }
    }

    rec.n++
    rec.rooms.add(room)

    if (crossed(this.total, ++this.total, TOTAL_STEP)) {
      this.dirty = true
    }

    return null
  }

  /** Messages the IP may still send today (negative = over). */
  msgsLeft(ip: string, now: number, limits: Limits, key: KeyCheck = 'open'): number {
    this.rollDay(now)

    return limits.ipMsgsDay * (key === 'ok' ? TRUSTED_FACTOR : 1) - (this.msgs.get(ipKey(ip)) ?? 0)
  }

  /** A room reports `n` messages of the IP; returns what is left for today. */
  // oxlint-disable-next-line eslint/max-params -- the gate API (ip, ..., now, limits, key), as admit
  spend(ip: string, n: number, now: number, limits: Limits, key: KeyCheck = 'open'): number {
    this.rollDay(now)
    const k = ipKey(ip)
    const before = this.msgs.get(k) ?? 0

    if (!this.msgs.has(k)) {
      trim(this.msgs, c => c < MSG_STEP)
    }

    this.msgs.set(k, before + n)

    if (crossed(before, before + n, MSG_STEP)) {
      this.dirty = true
    }

    return this.msgsLeft(ip, now, limits, key)
  }

  /** What to persist: exact counts as of now. Saved when a step is crossed, so a Gate evicted between saves (that
   *  needs a few idle minutes) forgets less than TOTAL_STEP connections and MSG_STEP messages per IP. Rounding up
   *  instead would add a step on every reload, and a shard reloads many times a day. */
  snapshot(now: number): GateState {
    const top = <V>(m: Map<string, V>, keep: (v: V) => boolean, by: (v: V) => number) =>
      [...m]
        .filter(([, v]) => keep(v))
        .sort((a, b) => by(b[1]) - by(a[1]))
        .slice(0, PERSIST_MAX)

    return {
      day: this.day,
      total: this.total,
      blocked: top(
        this.blocked,
        until => until > now,
        until => until,
      ),
      msgs: top(
        this.msgs,
        n => n >= MSG_STEP,
        n => n,
      ),
    }
  }

  restore(s: GateState, now: number) {
    for (const [k, until] of s.blocked ?? []) {
      if (until > now) {
        this.blocked.set(k, until)
      }
    }

    if (s.day !== utcDay(now)) {
      return
    }

    ;[this.day, this.total] = [s.day, s.total]

    for (const [k, n] of s.msgs ?? []) {
      this.msgs.set(k, n)
    }
  }

  private rollDay(now: number) {
    const today = utcDay(now)

    if (this.day === today) {
      return
    }

    ;[this.day, this.total] = [today, 0]
    this.msgs.clear()
  }

  private record(k: string, now: number): IpRecord {
    let rec = this.ips.get(k)

    if (!rec || now - rec.start > WINDOW_MS) {
      this.ips.delete(k) // re-inserted last: trim drops the oldest windows first
      trim(this.ips, r => now - r.start > WINDOW_MS)
      this.ips.set(k, (rec = { start: now, n: 0, rooms: new Set(), fails: 0 }))
    }

    return rec
  }
}
