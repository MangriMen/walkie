// Walkie relay on Cloudflare Workers + Durable Objects. The rules are shared with the Node relay
// (../../relay-core); this file is the Cloudflare adapter: routing, hibernating sockets, SQLite storage, alarms.
// Protocol: relay-core/src/protocol.ts. The room is chosen in the URL (`/?room=<id>`) because a Durable Object is
// addressed before any WebSocket message arrives; the access key comes in `Sec-WebSocket-Protocol`.
//
// Limits protect the free plan (100k Worker requests / day, 100k Durable Object row writes / day): see README.md.
import { DurableObject } from 'cloudflare:workers'
import { AdmissionGate } from '../../relay-core/src/gate.ts'
import { type Att, type Limits, type StoredMsg, CLOSE_BUSY, PING, PONG, PROTOCOL, checkEntry, limitsFrom, offeredProtocols, utcDay } from '../../relay-core/src/protocol.ts'
import { type Result, handleFrame, newAtt } from '../../relay-core/src/room.ts'
import type { RoomStore } from '../../relay-core/src/store.ts'

interface Env {
  ROOM: DurableObjectNamespace<Room>
  GATE: DurableObjectNamespace<Gate>
  RELAY_KEY?: string // secret: `wrangler secret put RELAY_KEY`; unset = open relay
  [limit: string]: unknown
}

const EMPTY_TTL_MS = 5 * 60 * 1000 // a dropped connection may come back for the history
const limitsOf = (env: Env): Limits => limitsFrom(n => env[n])

const send = (ws: WebSocket, o: unknown) => {
  try {
    ws.send(JSON.stringify(o))
  } catch {
    // socket already closed
  }
}

// ---- entry: checks that cost nothing, then admission, then the room ----------------------------------

/** Refuse in a way the app can show: a browser sees only "1006" for an HTTP error before the upgrade, so the
 *  socket is accepted, told why, and closed (the Node relay does the same). */
function refuse(offered: string[], message: string, code: number): Response {
  const [client, server] = Object.values(new WebSocketPair())
  server.accept()
  server.send(JSON.stringify({ type: 'error', message }))
  server.close(code, message)
  const protocol = offered.includes(PROTOCOL) ? PROTOCOL : offered[0] // a client of another version still gets its handshake through, then a readable refusal
  return new Response(null, { status: 101, webSocket: client, headers: protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined })
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('walkie relay\n')

    const offered = offeredProtocols(req.headers.get('Sec-WebSocket-Protocol'))
    const room = (new URL(req.url).searchParams.get('room') ?? '').toUpperCase()
    const bad = checkEntry(offered, room, env.RELAY_KEY)
    if (bad) return refuse(offered, bad.message, bad.code)

    const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
    const gate = env.GATE.get(env.GATE.idFromName('gate'))
    const refusal = await gate.admit(ip, room)
    if (refusal) return refuse(offered, refusal, CLOSE_BUSY)

    const headers = new Headers(req.headers)
    headers.set('X-Room', room) // set here, so a client cannot choose another room's object
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(new Request(req, { headers }))
  },
}

// ---- Gate: one object for the whole relay, counts connections (not messages) -------------------------

export class Gate extends DurableObject<Env> {
  private gate = new AdmissionGate()
  private loaded = false

  /** null = let in, otherwise the reason to refuse. */
  async admit(ip: string, room: string): Promise<string | null> {
    const now = Date.now()
    if (!this.loaded) {
      const saved = await this.ctx.storage.get<{ day: string; n: number }>('day')
      if (saved?.day === utcDay(now)) [this.gate.day, this.gate.total] = [saved.day, saved.n]
      this.loaded = true
    }
    const refusal = this.gate.admit(ip, room, now, limitsOf(this.env))
    if (!refusal && this.gate.total % 10 === 1) await this.ctx.storage.put('day', { day: this.gate.day, n: this.gate.total + 9 }) // few writes; a lost count only loosens the cap a little
    return refusal
  }
}

// ---- Room: one object per room code; sockets use the hibernation API, history lives in SQLite ---------

class SqlStore implements RoomStore {
  private day = ''
  private n = 0
  private ready = false
  constructor(private sql: SqlStorage, private keep: number) {}

  /** Tables and counters; run again after the room was wiped. */
  private init() {
    if (this.ready) return
    this.sql.exec('CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, c TEXT, ts INTEGER, cid INTEGER)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS msgs_cid ON msgs (uid, cid)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)')
    const saved = this.rawMeta('day')
    if (saved) {
      const [d, n] = saved.split(':')
      if (d === utcDay(Date.now())) [this.day, this.n] = [d, Number(n)]
    }
    this.ready = true
  }
  /** Today's count, kept when the room is wiped: leave + join must not reset the daily limit. */
  keptDay(): string | null {
    return this.day && this.n ? `${this.day}:${this.n}` : null
  }
  reset() {
    this.ready = false
    this.day = ''
    this.n = 0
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
    this.sql.exec('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, v)
  }
  epoch(): string {
    let e = this.meta('epoch')
    if (!e) this.setMeta('epoch', (e = String(Date.now())))
    return e
  }
  append(uid: number, c: string, ts: number, cid: number | null): StoredMsg {
    this.init()
    const { id } = this.sql.exec<{ id: number }>('INSERT INTO msgs (uid, c, ts, cid) VALUES (?, ?, ?, ?) RETURNING id', uid, c, ts, cid).one()
    if (id % 25 === 0) this.sql.exec('DELETE FROM msgs WHERE id <= ?', id - this.keep) // trim in batches
    return { id, uid, c, ts, cid }
  }
  since(lastId: number, limit: number): StoredMsg[] {
    this.init()
    return (this.sql.exec<{ id: number; uid: number; c: string; ts: number; cid: number | null }>('SELECT id, uid, c, ts, cid FROM msgs WHERE id > ? ORDER BY id DESC LIMIT ?', lastId, limit).toArray() as StoredMsg[]).reverse()
  }
  hasCid(uid: number, cid: number): boolean {
    this.init()
    return this.sql.exec('SELECT 1 FROM msgs WHERE uid = ? AND cid = ? LIMIT 1', uid, cid).toArray().length > 0
  }
  dayCount(day: string): number {
    this.init()
    return this.day === day ? this.n : 0
  }
  countDay(day: string) {
    this.init()
    if (this.day !== day) [this.day, this.n] = [day, 0]
    this.n++
    if (this.n % 25 === 1) this.setMeta('day', `${day}:${this.n + 24}`) // persisted in steps (writes are scarce), stored ahead: a reload may count too many, never too few
  }
}

export class Room extends DurableObject<Env> {
  private store: SqlStore
  private limits: Limits

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.limits = limitsOf(env)
    this.store = new SqlStore(ctx.storage.sql, this.limits.history)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG)) // pings never wake the object
  }

  private joined(except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets().filter(w => w !== except && (w.deserializeAttachment() as Att | null)?.joined)
  }

  async fetch(req: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair())
    server.serializeAttachment({ ...newAtt(this.limits, Date.now()), room: req.headers.get('X-Room') ?? '' })
    this.ctx.acceptWebSocket(server)
    const headers = offeredProtocols(req.headers.get('Sec-WebSocket-Protocol')).includes(PROTOCOL) ? { 'Sec-WebSocket-Protocol': PROTOCOL } : undefined
    return new Response(null, { status: 101, webSocket: client, headers })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') return
    const saved = ws.deserializeAttachment() as Att & { room: string }
    const res: Result = handleFrame(raw, saved, { store: this.store, room: saved.room, others: this.joined(ws).length, limits: this.limits, now: Date.now() })
    ws.serializeAttachment({ ...res.att, room: saved.room })
    for (const m of res.self) send(ws, m)
    if (res.all.length) for (const w of this.joined()) for (const m of res.all) send(w, m)
    if (res.close) ws.close(res.close.code, res.close.reason)
    if (res.joined && (await this.ctx.storage.getAlarm())) await this.ctx.storage.deleteAlarm() // somebody is here: no wipe
    if (res.left) await this.afterLeave(ws)
  }

  private async afterLeave(ws: WebSocket) {
    if (this.joined(ws).length) return
    // last one out deletes the room at once, unless someone dropped a moment ago (a sleeping phone may come back)
    const drop = Number(this.store.meta('lastDrop') ?? 0)
    if (Date.now() - drop > EMPTY_TTL_MS) await this.wipe()
    else await this.ctx.storage.setAlarm(drop + EMPTY_TTL_MS)
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    await this.dropped(ws)
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closing')
    } catch {
      // already closed
    }
  }
  async webSocketError(ws: WebSocket): Promise<void> {
    await this.dropped(ws)
  }

  private async dropped(ws: WebSocket) {
    const att = ws.deserializeAttachment() as Att | null
    if (!att?.joined) return // left properly, or never joined
    this.store.setMeta('lastDrop', String(Date.now()))
    if (!this.joined(ws).length) await this.ctx.storage.setAlarm(Date.now() + EMPTY_TTL_MS)
  }

  async alarm(): Promise<void> {
    if (this.joined().length) return
    await this.wipe()
  }

  private async wipe() {
    await this.ctx.storage.deleteAlarm()
    const kept = this.store.keptDay()
    await this.ctx.storage.deleteAll()
    this.store.reset()
    if (kept) this.store.setMeta('day', kept)
  }
}
