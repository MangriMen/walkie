// The Durable Object history store over node:sqlite (same SQL as Durable Object SQLite): ring buffer ids and
// order, since(), hasCid, daily count, wipe, and the move from the first version's `msgs` table.
// Run: bun run test from the repo root
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, test, vi } from 'vitest'
import { SqlStore } from '../src/sqlStore.ts'

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()

/** The SqlStorage calls the store makes, over node:sqlite; counts statements that change rows. */
function fakeSql(db: DatabaseSync) {
  const sql = {
    writes: 0,
    exec(query: string, ...args: unknown[]) {
      // node:sqlite rows have a null prototype
      const rows = db
        .prepare(query)
        .all(...(args as never[]))
        .map(r => ({ ...r })) as Record<string, unknown>[]
      if (/^\s*(INSERT|UPDATE|DELETE)/i.test(query))
        sql.writes += (db.prepare('SELECT changes() AS n').get() as { n: number } | undefined)?.n ?? 0
      return { toArray: () => rows, one: () => rows[0] }
    },
  }
  return sql
}
const count = (db: DatabaseSync, q: string) => (db.prepare(q).get() as { n: number } | undefined)?.n
const ids = (s: SqlStore, last = 0, limit = 100) => s.since(last, limit).map(m => m.id)

// fixed clock: the daily count and the epoch no longer depend on the real time of day
const NOW = Date.UTC(2026, 11, 7, 12)
afterEach(() => {
  vi.useRealTimers()
})

test('ring buffer, restart, daily count, wipe', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  const db = new DatabaseSync(':memory:')
  const sql = fakeSql(db)
  const s = new SqlStore(sql as never, 5)
  const e = s.epoch()
  ok(e === s.epoch(), 'epoch is stable')
  for (let i = 1; i <= 12; i++) s.append(i % 3, `c${i}`, 1000 + i, i)
  ok(ids(s).join() === '8,9,10,11,12', 'keeps the newest `keep`, oldest first')
  ok(ids(s, 10).join() === '11,12' && ids(s, 0, 2).join() === '11,12', 'since(lastId) and the limit')
  ok(count(db, 'SELECT COUNT(*) AS n FROM ring') === 5, 'the table never grows past `keep` rows')
  ok(s.hasCid(12 % 3, 12) && !s.hasCid(12 % 3, 1) && !s.hasCid(1, 12), 'hasCid sees what is in the ring only')
  sql.writes = 0
  s.append(1, 'x', 2000, 99)
  ok(sql.writes === 1, `one row written per message (${sql.writes})`)
  ok(count(db, "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index'") === 1, 'no secondary index (only the meta key)')

  const again = new SqlStore(sql as never, 5) // the object was evicted and woke up again
  ok(again.append(1, 'y', 2001, 100).id === 14 && again.epoch() === e, 'after a restart ids continue and the epoch stays')

  const day = new Date().toISOString().slice(0, 10)
  for (let i = 0; i < 3; i++) again.countDay(day)
  ok(
    again.dayCount(day) === 3 && new SqlStore(sql as never, 5).dayCount(day) === 25,
    'the daily count is stored ahead in steps of 25',
  )
  ok(again.keptDay(Date.now()) === `${day}:3` && again.keptDay(Date.now() + 86400000) === null, 'keptDay is today only')

  // wipe: deleteAll drops everything
  for (const t of ['ring', 'meta']) db.exec(`DROP TABLE ${t}`)
  again.reset()
  vi.setSystemTime(NOW + 2) // the epoch is a timestamp
  ok(
    again.since(0, 100).length === 0 && again.append(1, 'z', 3000, 1).id === 1 && again.epoch() !== e,
    'after a wipe: empty, ids from 1, new epoch',
  )
})

// a room of the first version: history in `msgs` with AUTOINCREMENT and an index
test('move from the first version `msgs` table', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, c TEXT, ts INTEGER, cid INTEGER)')
  db.exec('CREATE INDEX msgs_cid ON msgs (uid, cid)')
  db.exec('CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)')
  db.exec("INSERT INTO meta (k, v) VALUES ('epoch', '123')")
  for (let i = 1; i <= 30; i++) db.prepare('INSERT INTO msgs (uid, c, ts, cid) VALUES (?, ?, ?, ?)').run(7, `old${i}`, i, i)
  db.exec('DELETE FROM msgs WHERE id <= 20') // trimmed in batches as the first version did
  const s = new SqlStore(fakeSql(db) as never, 5)
  ok(s.epoch() === '123' && ids(s).join() === '26,27,28,29,30', 'old history moves over with its ids and epoch')
  ok(s.since(28, 100)[0].c === 'old29' && s.hasCid(7, 30), 'contents and cids are kept')
  ok(s.append(7, 'new', 31, 31).id === 31 && ids(s).join() === '27,28,29,30,31', 'ids continue after the old ones')
  ok(
    !db.prepare("SELECT name FROM sqlite_master WHERE name IN ('msgs', 'msgs_cid')").all().length,
    'the old table and index are gone',
  )
})
