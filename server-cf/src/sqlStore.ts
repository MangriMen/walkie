// History of one room in Durable Object SQLite. Writes are the scarce resource on the free plan (100k rows/day),
// so history is a ring buffer: slot = id % keep, one row updated in place per message, no secondary index and no
// delete batches. hasCid scans the ring (at most `keep` rows; reads are cheap compared to writes).
import { utcDay } from '../../relay-core/src/limits.ts'
import type { StoredMsg } from '../../relay-core/src/protocol.ts'
import type { RoomStore } from '../../relay-core/src/store.ts'

type Row = { id: number; uid: number; c: string; ts: number; cid: number | null }

export class SqlStore implements RoomStore {
  private day = ''
  private n = 0
  private last = 0 // id of the newest message
  private ready = false
  private sql: SqlStorage // test/sqlStore.test.ts passes the same calls to bun:sqlite
  private keep: number
  constructor(sql: SqlStorage, keep: number) {
    this.sql = sql
    this.keep = keep
  }

  /** Tables and counters; run again after the room was wiped. */
  private init() {
    if (this.ready) {
      return
    }

    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS ring (slot INTEGER PRIMARY KEY, id INTEGER, uid INTEGER, c TEXT, ts INTEGER, cid INTEGER, dn INTEGER)',
    )

    // rooms of the previous version have no `dn` (the day's count at the time of the message)
    if (
      !this.sql
        .exec<{ name: string }>("SELECT name FROM pragma_table_info('ring') WHERE name = 'dn'")
        .toArray().length
    ) {
      this.sql.exec('ALTER TABLE ring ADD COLUMN dn INTEGER')
    }

    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)')
    this.migrate()

    this.last = Number(
      this.sql.exec<{ m: number | null }>('SELECT MAX(id) AS m FROM ring').one().m ?? 0,
    )

    // The day's count survives a hibernation wake-up exactly: it rides in the row of every message (no extra write)
    // and in `meta.day` (a wiped room keeps its count there). The larger of the two wins.
    const today = utcDay(Date.now())
    const saved = this.rawMeta('day')

    if (saved) {
      const [d, n] = saved.split(':')

      if (d === today) {
        ;[this.day, this.n] = [d, Number(n)]
      }
    }

    const top = this.sql
      .exec<{ ts: number; dn: number | null }>('SELECT ts, dn FROM ring ORDER BY id DESC LIMIT 1')
      .toArray()[0]

    if (top?.dn && utcDay(top.ts * 1000) === today && top.dn > (this.day === today ? this.n : 0)) {
      ;[this.day, this.n] = [today, top.dn]
    }

    this.ready = true
  }
  /** Rooms of the first version kept history in `msgs` (autoincrement + index): move what history needs, same ids. */
  private migrate() {
    if (
      !this.sql
        .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'msgs'")
        .toArray().length
    ) {
      return
    }

    this.sql.exec(
      'INSERT OR REPLACE INTO ring (slot, id, uid, c, ts, cid) SELECT id % ?, id, uid, c, ts, cid FROM msgs ORDER BY id DESC LIMIT ?',
      this.keep,
      this.keep,
    )

    this.sql.exec('DROP TABLE msgs')
  }
  /** Today's count, kept when the room is wiped: leave + join must not reset the daily limit. null = nothing today. */
  keptDay(now: number): string | null {
    this.init()

    return this.day === utcDay(now) && this.n ? `${this.day}:${this.n}` : null
  }
  reset() {
    this.ready = false
    this.day = ''
    this.n = 0
    this.last = 0
  }
  private rawMeta(k: string): string | undefined {
    return this.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', k).toArray()[0]?.v
  }
  meta(k: string): string | undefined {
    this.init()

    return this.rawMeta(k)
  }
  setMeta(k: string, v: string) {
    this.init()

    this.sql.exec(
      'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
      k,
      v,
    )
  }
  epoch(): string {
    let e = this.meta('epoch')

    if (!e) {
      this.setMeta('epoch', (e = String(Date.now())))
    }

    return e
  }
  append(uid: number, c: string, ts: number, cid: number | null): StoredMsg {
    this.init()
    const id = ++this.last

    this.sql.exec(
      'INSERT INTO ring (slot, id, uid, c, ts, cid, dn) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slot) DO UPDATE SET id = excluded.id, uid = excluded.uid, c = excluded.c, ts = excluded.ts, cid = excluded.cid, dn = excluded.dn',
      id % this.keep,
      id,
      uid,
      c,
      ts,
      cid,
      this.day === utcDay(ts * 1000) ? this.n : null,
    )

    return { id, uid, c, ts, cid }
  }
  since(lastId: number, limit: number): StoredMsg[] {
    this.init()

    return this.sql
      .exec<Row>(
        'SELECT id, uid, c, ts, cid FROM ring WHERE id > ? ORDER BY id DESC LIMIT ?',
        lastId,
        limit,
      )
      .toArray()
      .reverse()
  }
  hasCid(uid: number, cid: number): boolean {
    this.init()

    return (
      this.sql.exec('SELECT 1 FROM ring WHERE uid = ? AND cid = ? LIMIT 1', uid, cid).toArray()
        .length > 0
    )
  }
  dayCount(day: string): number {
    this.init()

    return this.day === day ? this.n : 0
  }
  countDay(day: string) {
    this.init()

    if (this.day !== day) {
      ;[this.day, this.n] = [day, 0]
    }

    this.n++ // persisted by append() (the room calls countDay before it), not on its own: no extra write
  }
}
