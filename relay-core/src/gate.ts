import type { Limits } from './protocol.ts'
import { utcDay } from './protocol.ts'

interface IpRecord {
  start: number
  n: number
  rooms: Set<string>
}

/** Admission by connection (not by message): per-IP rate, rooms per IP, and a cap for the whole relay per day. */
export class AdmissionGate {
  private ips = new Map<string, IpRecord>()
  day = ''
  total = 0

  /** null = let in, otherwise the reason to refuse. */
  admit(ip: string, room: string, now: number, limits: Limits): string | null {
    const today = utcDay(now)
    if (this.day !== today) [this.day, this.total] = [today, 0]
    if (this.total >= limits.dailyConnectCap) return 'relay is full for today, try again tomorrow'

    const windowMs = 10 * 60 * 1000
    let rec = this.ips.get(ip)
    if (!rec || now - rec.start > windowMs) this.ips.set(ip, (rec = { start: now, n: 0, rooms: new Set() }))
    if (rec.n >= limits.ipConnects10min) return 'too many connections, wait a few minutes'
    if (!rec.rooms.has(room) && rec.rooms.size >= limits.ipRooms10min) return 'too many rooms, wait a few minutes'
    rec.n++
    rec.rooms.add(room)
    if (this.ips.size > 2000) for (const [k, r] of this.ips) if (now - r.start > windowMs) this.ips.delete(k)
    this.total++
    return null
  }
}
