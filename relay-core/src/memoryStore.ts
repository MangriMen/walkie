// RoomStore in memory: history of one room for the Node relay and the tests.
import type { StoredMsg } from './protocol.ts'
import type { RoomStore } from './store.ts'

/** Messages of one room today. Kept by the adapter outside the store, so a wiped room keeps its daily count. */
export interface DayCount {
  day: string
  n: number
}

/** Room storage in memory (Node adapter, tests). `keep` = history length, `count` = the room's daily counter. */
export class MemoryStore implements RoomStore {
  private msgs: StoredMsg[] = []
  private next = 1
  private e = `${Date.now()}${Math.floor(Math.random() * 1e6)}`
  private keep: number
  private count: DayCount
  constructor(keep = 100, count: DayCount = { day: '', n: 0 }) {
    this.keep = keep
    this.count = count
  }

  epoch() {
    return this.e
  }
  append(uid: number, c: string, ts: number, cid: number | null): StoredMsg {
    const m = { id: this.next++, uid, c, ts, cid }
    this.msgs.push(m)

    if (this.msgs.length > this.keep) {
      this.msgs.shift()
    }

    return m
  }
  since(lastId: number, limit: number) {
    return this.msgs.filter(m => m.id > lastId).slice(-limit)
  }
  hasCid(uid: number, cid: number) {
    return this.msgs.some(m => m.uid === uid && m.cid === cid)
  }
  dayCount(day: string) {
    return this.count.day === day ? this.count.n : 0
  }
  countDay(day: string) {
    if (this.count.day !== day) {
      ;[this.count.day, this.count.n] = [day, 0]
    }

    this.count.n++
  }
}
