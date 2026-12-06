import type { StoredMsg } from './protocol.ts'
import type { RoomStore } from './store.ts'

/** Room storage in memory (Node adapter, tests). `keep` = history length. */
export class MemoryStore implements RoomStore {
  private msgs: StoredMsg[] = []
  private next = 1
  private e = `${Date.now()}${Math.floor(Math.random() * 1e6)}`
  private day = ''
  private n = 0
  private keep: number
  constructor(keep = 100) {
    this.keep = keep
  }

  epoch() {
    return this.e
  }
  append(uid: number, c: string, ts: number, cid: number | null): StoredMsg {
    const m = { id: this.next++, uid, c, ts, cid }
    this.msgs.push(m)
    if (this.msgs.length > this.keep) this.msgs.shift()
    return m
  }
  since(lastId: number, limit: number) {
    return this.msgs.filter(m => m.id > lastId).slice(-limit)
  }
  hasCid(uid: number, cid: number) {
    return this.msgs.some(m => m.uid === uid && m.cid === cid)
  }
  dayCount(day: string) {
    return this.day === day ? this.n : 0
  }
  countDay(day: string) {
    if (this.day !== day) [this.day, this.n] = [day, 0]
    this.n++
  }
}
