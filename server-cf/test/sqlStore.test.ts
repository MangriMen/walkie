// The Durable Object history store over bun:sqlite (same SQL as Durable Object SQLite): ring buffer ids and
// order, since(), hasCid, daily count, wipe, and the move from the first version's `msgs` table.
// Run: bun server-cf/test/sqlStore.test.ts
import { Database } from 'bun:sqlite'
import { SqlStore } from '../src/sqlStore.ts'

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}

/** The SqlStorage calls the store makes, over bun:sqlite; counts statements that change rows. */
function fakeSql(db: Database) {
  const sql = {
    writes: 0,
    exec(query: string, ...args: unknown[]) {
      const rows = db.query(query).all(...(args as never[])) as Record<string, unknown>[]
      if (/^\s*(INSERT|UPDATE|DELETE)/i.test(query)) sql.writes += db.query('SELECT changes() AS n').get<{ n: number }>()?.n ?? 0
      return { toArray: () => rows, one: () => rows[0] }
    },
  }
  return sql
}
const ids = (s: SqlStore, last = 0, limit = 100) => s.since(last, limit).map(m => m.id)

{
  const db = new Database(':memory:')
  const sql = fakeSql(db)
  const s = new SqlStore(sql as never, 5)
  const e = s.epoch()
  ok(e === s.epoch(), 'epoch is stable')
  for (let i = 1; i <= 12; i++) s.append(i % 3, `c${i}`, 1000 + i, i)
  ok(ids(s).join() === '8,9,10,11,12', 'keeps the newest `keep`, oldest first')
  ok(ids(s, 10).join() === '11,12' && ids(s, 0, 2).join() === '11,12', 'since(lastId) and the limit')
  ok(db.query('SELECT COUNT(*) AS n FROM ring').get<{ n: number }>()?.n === 5, 'the table never grows past `keep` rows')
  ok(s.hasCid(12 % 3, 12) && !s.hasCid(12 % 3, 1) && !s.hasCid(1, 12), 'hasCid sees what is in the ring only')
  sql.writes = 0
  s.append(1, 'x', 2000, 99)
  ok(sql.writes === 1, `one row written per message (${sql.writes})`)
  ok(
    db.query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index'").get<{ n: number }>()?.n === 1,
    'no secondary index (only the meta key)',
  )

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
  for (const t of ['ring', 'meta']) db.run(`DROP TABLE ${t}`)
  again.reset()
  Bun.sleepSync(2) // the epoch is a timestamp
  ok(
    again.since(0, 100).length === 0 && again.append(1, 'z', 3000, 1).id === 1 && again.epoch() !== e,
    'after a wipe: empty, ids from 1, new epoch',
  )
}

// a room of the first version: history in `msgs` with AUTOINCREMENT and an index
{
  const db = new Database(':memory:')
  db.run('CREATE TABLE msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, c TEXT, ts INTEGER, cid INTEGER)')
  db.run('CREATE INDEX msgs_cid ON msgs (uid, cid)')
  db.run('CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)')
  db.run("INSERT INTO meta (k, v) VALUES ('epoch', '123')")
  for (let i = 1; i <= 30; i++) db.run('INSERT INTO msgs (uid, c, ts, cid) VALUES (?, ?, ?, ?)', [7, `old${i}`, i, i])
  db.run('DELETE FROM msgs WHERE id <= 20') // trimmed in batches as the first version did
  const s = new SqlStore(fakeSql(db) as never, 5)
  ok(s.epoch() === '123' && ids(s).join() === '26,27,28,29,30', 'old history moves over with its ids and epoch')
  ok(s.since(28, 100)[0].c === 'old29' && s.hasCid(7, 30), 'contents and cids are kept')
  ok(s.append(7, 'new', 31, 31).id === 31 && ids(s).join() === '27,28,29,30,31', 'ids continue after the old ones')
  ok(
    !db.query("SELECT name FROM sqlite_master WHERE name IN ('msgs', 'msgs_cid')").all().length,
    'the old table and index are gone',
  )
}

console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
