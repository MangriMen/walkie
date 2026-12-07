import type { KeyCheck, Limits, Refusal } from './protocol.ts'
import { CLOSE_BUSY, CLOSE_DENIED, ipKey, utcDay } from './protocol.ts'

interface IpRecord {
  start: number
  n: number
  rooms: Set<string>
  fails: number
}

export const WINDOW_MS = 10 * 60 * 1000
export const KEY_FAILS_MAX = 10 // wrong access keys from one IP per window; then every attempt is refused
export const TRUSTED_FACTOR = 4 // per-IP limits for connections with a valid access key (people behind one NAT)
export const BLOCKED = 'too many attempts, wait a few minutes' // refused for guessing keys (CLOSE_BUSY)

/** Admission by connection (not by message): wrong-key throttle, per-IP rate, rooms per IP, and a cap for the
 *  whole relay per day. IPs are counted by `ipKey` (IPv6 by /64). */
export class AdmissionGate {
  private ips = new Map<string, IpRecord>()
  day = ''
  total = 0

  /** null = let in, otherwise the refusal. `key`: see keyCheck ('ok' relaxes the per-IP limits). */
  admit(ip: string, room: string, now: number, limits: Limits, key: KeyCheck = 'open'): Refusal | null {
    const rec = this.record(ipKey(ip), now)
    if (rec.fails >= KEY_FAILS_MAX) return { message: BLOCKED, code: CLOSE_BUSY }
    if (key === 'bad') {
      rec.fails++
      return { message: 'access denied', code: CLOSE_DENIED }
    }

    const today = utcDay(now)
    if (this.day !== today) [this.day, this.total] = [today, 0]
    if (this.total >= limits.dailyConnectCap) return { message: 'relay is full for today, try again tomorrow', code: CLOSE_BUSY }

    const f = key === 'ok' ? TRUSTED_FACTOR : 1
    if (rec.n >= limits.ipConnects10min * f) return { message: 'too many connections, wait a few minutes', code: CLOSE_BUSY }
    if (!rec.rooms.has(room) && rec.rooms.size >= limits.ipRooms10min * f)
      return { message: 'too many rooms, wait a few minutes', code: CLOSE_BUSY }
    rec.n++
    rec.rooms.add(room)
    this.total++
    return null
  }

  private record(k: string, now: number): IpRecord {
    let rec = this.ips.get(k)
    if (!rec || now - rec.start > WINDOW_MS) {
      if (this.ips.size > 2000) for (const [key, r] of this.ips) if (now - r.start > WINDOW_MS) this.ips.delete(key)
      this.ips.set(k, (rec = { start: now, n: 0, rooms: new Set(), fails: 0 }))
    }
    return rec
  }
}
