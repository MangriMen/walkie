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
import { AdmissionGate, BLOCKED, type GateState, WINDOW_MS, gateShard, needsSync } from '../../relay-core/src/gate.ts'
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
// Gate objects; an IP always lands on the same one (gateShard), so its counters are exact. Changing this mid-day
// moves IPs to other shards with fresh counters until midnight UTC.
const GATE_SHARDS = 8
const gateFor = (env: Env, ip: string) => env.GATE.get(env.GATE.idFromName(`gate-${gateShard(ip, GATE_SHARDS)}`))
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
    const key = keyCheck(offered, env.RELAY_KEY)
    const { refusal, left } = await gateFor(env, ip).admit(ip, room, key)
    if (refusal) {
      if (refusal.message === BLOCKED) {
        if (blockedIps.size > 1000) blockedIps.clear()
        blockedIps.set(ipKey(ip), now + WINDOW_MS)
      }
      return refuse(offered, refusal.message, refusal.code)
    }

    const headers = new Headers(req.headers)
    // set here (a client cannot reach a Room directly), so it cannot choose another room's object or another budget
    headers.set('X-Room', room)
    headers.set('X-IP', ipKey(ip))
    headers.set('X-Key', key)
    headers.set('X-Left', String(left))
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(new Request(req, { headers }))
  },
}

// ---- Gate: GATE_SHARDS objects, an IP always on the same one; counts connections, and messages in batches ----

export class Gate extends DurableObject<Env> {
  private gate = new AdmissionGate()
  private loaded = false
  // Each shard enforces its share of the daily connection cap: the sum is the cap. One busy IP (or NAT) can fill
  // only its own shard, i.e. lock out about 1/GATE_SHARDS of the users, and the cap is reached a bit early when
  // the shards are uneven. It is a backstop anyway: the real flood protection is a WAF rule (README).
  private limits: Limits

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const l = limitsOf(env)
    this.limits = { ...l, dailyConnectCap: Math.ceil(l.dailyConnectCap / GATE_SHARDS) }
  }

  /** null refusal = let in; `left` = the IP's message budget for today (wrong keys are counted here too). */
  async admit(ip: string, room: string, key: KeyCheck): Promise<{ refusal: Refusal | null; left: number }> {
    const now = await this.load()
    const refusal = this.gate.admit(ip, room, now, this.limits, key)
    const left = refusal ? 0 : this.gate.msgsLeft(ip, now, this.limits, key)
    await this.save(now)
    return { refusal, left }
  }

  /** A room reports `n` messages of the IP (in batches of BUDGET_SYNC); returns what is left today. */
  async spend(ip: string, n: number, key: KeyCheck): Promise<number> {
    const now = await this.load()
    const left = this.gate.spend(ip, n, now, this.limits, key)
    await this.save(now)
    return left
  }

  /** Day, total, blocks and heavy senders survive eviction; the 10-minute windows are memory only. */
  private async load(): Promise<number> {
    if (!this.loaded) {
      const saved = await this.ctx.storage.get<GateState>('state')
      if (saved) this.gate.restore(saved, Date.now())
      this.loaded = true
    }
    return Date.now()
  }
  /** One row write, only when a step was crossed or a block added (see AdmissionGate.snapshot). */
  private async save(now: number) {
    if (!this.gate.dirty) return
    this.gate.dirty = false
    await this.ctx.storage.put('state', this.gate.snapshot(now))
  }
}

// ---- Room: one object per room code; sockets use the hibernation API, history lives in SQLite ---------

/** Per-socket state in the WebSocket attachment (survives hibernation). */
interface Sock extends Att {
  room: string
  ip?: string // ip key, for the message budget (missing in attachments of older versions: no budget)
  key?: KeyCheck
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
    const ip = req.headers.get('X-IP') ?? ''
    const left = Number(req.headers.get('X-Left') ?? NaN)
    const att: Sock = {
      ...newAtt(this.limits, now),
      room: req.headers.get('X-Room') ?? '',
      seen: now,
      since: now,
      ...(ip && Number.isFinite(left)
        ? { ip, key: req.headers.get('X-Key') === 'ok' ? 'ok' : 'open', left, pend: 0, day: utcDay(now) }
        : {}),
    }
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
    if (needsSync(next)) await this.sync(ws, next)
    if (res.joined && (await this.ctx.storage.getAlarm())) await this.ctx.storage.deleteAlarm() // somebody is here: no wipe
    if (res.left) await this.settle(now)
  }

  /** Reports the socket's pending messages to its IP's Gate and takes the fresh budget back. Other frames may run
   *  while this waits, so the attachment is read again afterwards and only the budget fields are changed. */
  private async sync(ws: WebSocket, a: Sock) {
    const n = a.pend ?? 0
    ws.serializeAttachment({ ...a, pend: 0 })
    const left = await this.report(a, n)
    try {
      const cur = ws.deserializeAttachment() as Sock | null
      if (!cur || cur.dead) return
      const pend = cur.pend ?? 0
      ws.serializeAttachment(
        left === null
          ? { ...cur, pend: pend + n, left: Math.max(cur.left ?? 1, 1) } // Gate unreachable: retry with the next message
          : { ...cur, left: left - pend, day: utcDay(Date.now()) },
      )
    } catch {
      // closed meanwhile: its own pend was reported on close
    }
  }

  /** `n` messages of the socket's IP to the Gate; the IP's budget left, or null if the Gate could not be asked. */
  private async report(a: Sock, n = a.pend ?? 0): Promise<number | null> {
    if (!n || !a.ip) return null
    try {
      return await gateFor(this.env, a.ip).spend(a.ip, n, a.key ?? 'open')
    } catch {
      return null
    }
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
      w.serializeAttachment({ ...a, joined: false, dead: true, pend: 0 })
      await this.report(a)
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
    if (!att || att.dead) return // already handled
    try {
      ws.serializeAttachment({ ...att, joined: false, dead: true, pend: 0 }) // close and error may both arrive
    } catch {
      // closed socket
    }
    await this.report(att) // messages the Gate has not heard of yet
    if (att.joined) await this.afterDrop(Date.now(), ws) // not if it left properly or never joined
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
