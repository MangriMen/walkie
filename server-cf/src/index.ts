// Walkie relay on Cloudflare Workers + Durable Objects. The rules are shared with the Node relay
// (../../relay-core); this file is the Cloudflare adapter: routing, hibernating sockets, SQLite storage, alarms.
// Protocol: relay-core/src/protocol.ts. The room is chosen in the URL (`/?room=<id>`) because a Durable Object is
// addressed before any WebSocket message arrives; the access key comes in `Sec-WebSocket-Protocol` (proxies and
// log pipelines in front of the relay should not record that header or the query string).
//
// Limits protect the free plan (100k Worker requests / day, 100k Durable Object row writes / day): see README.md.
// Set RELAY_KEY (16+ random characters): without it anyone who finds the address can use the relay. The Node relay
// refuses to run open on the network without a key; here the existing configuration is kept, so it is up to you.
import { DurableObject } from 'cloudflare:workers'
import { AdmissionGate, BLOCKED, WINDOW_MS } from '../../relay-core/src/gate.ts'
import {
  type Att,
  type KeyCheck,
  type Limits,
  type Refusal,
  CLOSE_BUSY,
  PING,
  PONG,
  checkEntry,
  ipKey,
  isStale,
  keyCheck,
  limitsFrom,
  membersFrame,
  offeredProtocols,
  commaList,
  pickProtocol,
  utcDay,
} from '../../relay-core/src/protocol.ts'
import { type Result, handleFrame, newAtt } from '../../relay-core/src/room.ts'
import { SqlStore } from './sqlStore.ts'

interface Env {
  ROOM: DurableObjectNamespace<Room>
  GATE: DurableObjectNamespace<Gate>
  RELAY_KEY?: string // secret: `wrangler secret put RELAY_KEY`; unset = open relay
  ALLOWED_ORIGINS?: string // comma list of page origins allowed to connect; unset = any
  [limit: string]: unknown
}

const EMPTY_TTL_MS = 5 * 60 * 1000 // a dropped connection may come back for the history
const limitsOf = (env: Env): Limits => limitsFrom(n => env[n])
const nextUtcMidnight = (now: number) => {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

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
  const protocol = pickProtocol(offered) // another version still gets its handshake through, then a readable refusal; never a k.* (the key)
  return new Response(null, {
    status: 101,
    webSocket: client,
    headers: protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined,
  })
}

// IPs the Gate refused for guessing keys: further attempts are refused here without a Gate request (per isolate,
// best effort; the Gate stays the authority).
const blockedIps = new Map<string, number>()

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('walkie relay\n')

    const offered = offeredProtocols(req.headers.get('Sec-WebSocket-Protocol'))
    const room = (new URL(req.url).searchParams.get('room') ?? '').toUpperCase()
    const bad = checkEntry(offered, room, req.headers.get('Origin'), commaList(env.ALLOWED_ORIGINS))
    if (bad) return refuse(offered, bad.message, bad.code)

    const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
    const now = Date.now()
    if ((blockedIps.get(ipKey(ip)) ?? 0) > now) return refuse(offered, BLOCKED, CLOSE_BUSY)
    // One Gate for the whole relay: it handles far more than the free plan allows. Sharding it by IP would split
    // the daily cap between shards, so it is not done.
    const gate = env.GATE.get(env.GATE.idFromName('gate'))
    const refusal = await gate.admit(ip, room, keyCheck(offered, env.RELAY_KEY))
    if (refusal) {
      if (refusal.message === BLOCKED) {
        if (blockedIps.size > 1000) blockedIps.clear()
        blockedIps.set(ipKey(ip), now + WINDOW_MS)
      }
      return refuse(offered, refusal.message, refusal.code)
    }

    const headers = new Headers(req.headers)
    headers.set('X-Room', room) // set here, so a client cannot choose another room's object
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(new Request(req, { headers }))
  },
}

// ---- Gate: one object for the whole relay, counts connections (not messages) -------------------------

export class Gate extends DurableObject<Env> {
  private gate = new AdmissionGate()
  private loaded = false

  /** null = let in, otherwise the refusal (wrong keys are counted here: guessing is throttled per IP). */
  async admit(ip: string, room: string, key: KeyCheck): Promise<Refusal | null> {
    const now = Date.now()
    if (!this.loaded) {
      const saved = await this.ctx.storage.get<{ day: string; n: number }>('day')
      if (saved?.day === utcDay(now)) [this.gate.day, this.gate.total] = [saved.day, saved.n]
      this.loaded = true
    }
    const refusal = this.gate.admit(ip, room, now, limitsOf(this.env), key)
    if (!refusal && this.gate.total % 10 === 1) await this.ctx.storage.put('day', { day: this.gate.day, n: this.gate.total + 9 }) // few writes; a lost count only loosens the cap a little
    return refusal
  }
}

// ---- Room: one object per room code; sockets use the hibernation API, history lives in SQLite ---------

/** Per-socket state in the WebSocket attachment (survives hibernation). */
interface Sock extends Att {
  room: string
  seen: number // ms of the last frame that reached the object (pings are answered without it: see sweep)
  since: number // ms since the socket is not in the room (opened, or left)
  dead?: boolean // closed by the relay; ignored until the runtime lets go of it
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

  private live(): [WebSocket, Sock][] {
    return this.ctx
      .getWebSockets()
      .map(w => [w, w.deserializeAttachment() as Sock | null] as const)
      .filter((p): p is [WebSocket, Sock] => !!p[1] && !p[1].dead)
  }
  private joined(except?: WebSocket): WebSocket[] {
    return this.live()
      .filter(([w, a]) => w !== except && a.joined)
      .map(([w]) => w)
  }

  async fetch(req: Request): Promise<Response> {
    const offered = offeredProtocols(req.headers.get('Sec-WebSocket-Protocol'))
    const now = Date.now()
    await this.sweep(now)
    if (this.live().length >= 2 * this.limits.maxRoomUsers) return refuse(offered, 'room is full', CLOSE_BUSY) // joined or not
    const [client, server] = Object.values(new WebSocketPair())
    const att: Sock = { ...newAtt(this.limits, now), room: req.headers.get('X-Room') ?? '', seen: now, since: now }
    server.serializeAttachment(att)
    this.ctx.acceptWebSocket(server)
    const protocol = pickProtocol(offered)
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined,
    })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const saved = ws.deserializeAttachment() as Sock | null
    if (typeof raw !== 'string' || !saved || saved.dead) return
    const now = Date.now()
    await this.sweep(now, ws)
    const res: Result = handleFrame(raw, saved, {
      store: this.store,
      room: saved.room,
      others: this.joined(ws).length,
      limits: this.limits,
      now,
    })
    const next: Sock = { ...res.att, room: saved.room, seen: now, since: res.left ? now : (saved.since ?? now) }
    ws.serializeAttachment(next)
    for (const m of res.self) send(ws, m)
    if (res.all.length) for (const w of this.joined()) for (const m of res.all) send(w, m)
    if (res.others?.length) for (const w of this.joined(ws)) for (const m of res.others) send(w, m)
    if (res.close) ws.close(res.close.code, res.close.reason)
    if (res.joined && (await this.ctx.storage.getAlarm())) await this.ctx.storage.deleteAlarm() // somebody is here: no wipe
    if (res.left) await this.settle(now)
  }

  /** Dead links (no close ever arrives) and sockets that do not join are closed whenever the object is awake
   *  anyway (a connection, a message, an alarm), so ghosts cannot fill the room or keep it from being wiped.
   *  Activity = the last frame that woke the object or the last auto-answered ping, whichever is newer. */
  private async sweep(now: number, except?: WebSocket) {
    let dropped = false
    for (const [w, a] of this.live()) {
      if (w === except) continue
      if (a.seen === undefined) {
        w.serializeAttachment({ ...a, seen: now, since: now }) // from an older version: start the clock now
        continue
      }
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(w)?.getTime() ?? 0
      if (!isStale(a.joined, Math.max(a.seen, pinged), a.since ?? a.seen, now, this.limits)) continue
      w.serializeAttachment({ ...a, joined: false, dead: true })
      try {
        w.close(1001, 'idle')
      } catch {
        // already closed
      }
      dropped ||= a.joined
    }
    if (dropped) await this.afterDrop(now)
  }

  /** A joined socket is gone without a leave: tell the others, keep the room for a while (it may come back). */
  private async afterDrop(now: number, except?: WebSocket) {
    this.store.setMeta('lastDrop', String(now))
    const left = this.joined(except)
    for (const w of left) send(w, membersFrame(left.length))
    if (!left.length) await this.ctx.storage.setAlarm(now + EMPTY_TTL_MS)
  }

  /** Nobody is joined: delete the room now, or later if someone dropped a moment ago (a sleeping phone may come back). */
  private async settle(now: number) {
    if (this.joined().length) return
    const drop = Number(this.store.meta('lastDrop') ?? 0)
    if (now - drop >= EMPTY_TTL_MS) await this.wipe(now)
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
    const att = ws.deserializeAttachment() as Sock | null
    if (!att?.joined || att.dead) return // left properly, never joined, or already handled
    try {
      ws.serializeAttachment({ ...att, joined: false, dead: true }) // close and error may both arrive
    } catch {
      // closed socket
    }
    await this.afterDrop(Date.now(), ws)
  }

  async alarm(): Promise<void> {
    const now = Date.now()
    await this.sweep(now)
    await this.settle(now)
  }

  /** Deletes the room. Today's message count is kept for the daily limit, and deleted at the next UTC midnight so
   *  an unused room frees its storage. */
  private async wipe(now: number) {
    await this.ctx.storage.deleteAlarm()
    const kept = this.store.keptDay(now)
    await this.ctx.storage.deleteAll()
    this.store.reset()
    if (kept) {
      this.store.setMeta('day', kept)
      await this.ctx.storage.setAlarm(nextUtcMidnight(now))
    }
  }
}
