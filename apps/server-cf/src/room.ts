// Room Durable Object: one object per room code. Sockets use the hibernation API (state in attachments, pings
// answered without waking the object), history lives in SQLite (sqlStore.ts), alarms wipe an empty room. Every
// frame goes through the core rules (packages/relay-core/src/room.ts); this class applies the Result.
import { DurableObject } from 'cloudflare:workers'
import { offeredProtocols } from 'walkie-relay-core/entry'
import { budgetAtt, needsSync } from 'walkie-relay-core/gate'
import {
  EMPTY_TTL_MS,
  LIVE_SWEEP_MS,
  type Limits,
  isStale,
  maxSockets,
  nextUtcMidnight,
} from 'walkie-relay-core/limits'
import { CLOSE_BUSY, ERR_ROOM_FULL, PING, PONG, membersFrame } from 'walkie-relay-core/protocol'
import { type Result, fanOut, handleFrame, newAtt } from 'walkie-relay-core/room'

import { report, sync } from './budget.ts'
import { type Env, limitsOf } from './config.ts'
import { type Sock, closeQuietly, refuse, send, upgraded } from './sockets.ts'
import { SqlStore } from './sqlStore.ts'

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

    if (this.live().length >= maxSockets(this.limits)) {
      return refuse(offered, ERR_ROOM_FULL, CLOSE_BUSY) // joined or not
    }

    const [client, server] = Object.values(new WebSocketPair())
    const ip = req.headers.get('X-IP') ?? ''
    const left = Number(req.headers.get('X-Left') ?? NaN)
    const att: Sock = {
      ...newAtt(this.limits, now),
      room: req.headers.get('X-Room') ?? '',
      seen: now,
      since: now,
      ...(ip && Number.isFinite(left)
        ? { ip, key: req.headers.get('X-Key') === 'ok' ? 'ok' : 'open', ...budgetAtt(left, now) }
        : {}),
    }
    server.serializeAttachment(att)
    this.ctx.acceptWebSocket(server)

    return upgraded(client, offered)
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') {
      return
    }

    const now = Date.now()
    await this.sweep(now, ws) // awaits the Gate: another frame of this socket may be handled meanwhile
    const saved = ws.deserializeAttachment() as Sock | null // so read the state only after it

    if (!saved || saved.dead) {
      return
    }

    const res: Result = handleFrame(raw, saved, {
      store: this.store,
      room: saved.room,
      others: this.joined(ws).length,
      limits: this.limits,
      now,
    })
    const next: Sock = {
      ...res.att,
      room: saved.room,
      seen: now,
      since: res.left ? now : (saved.since ?? now),
    }
    ws.serializeAttachment(next)
    fanOut(res, ws, this.joined(), send)

    if (res.close) {
      ws.close(res.close.code, res.close.reason)
    }

    if (needsSync(next)) {
      await sync(this.env, ws, next)
    }

    if (res.joined && ((await this.ctx.storage.getAlarm()) ?? Infinity) > now + LIVE_SWEEP_MS) {
      await this.ctx.storage.setAlarm(now + LIVE_SWEEP_MS) // somebody is here: check for dead links, no wipe
    }

    if (res.left) {
      await this.settle(now)
    }
  }

  /** Dead links (no close ever arrives) and sockets that do not join are closed whenever the object is awake
   *  anyway (a connection, a message, an alarm), so ghosts cannot fill the room or keep it from being wiped.
   *  Activity = the last frame that woke the object or the last auto-answered ping, whichever is newer. */
  private async sweep(now: number, except?: WebSocket) {
    let dropped = false

    for (const [w, a] of this.live()) {
      if (w === except) {
        continue
      }

      if (a.seen === undefined) {
        w.serializeAttachment({ ...a, seen: now, since: now }) // from an older version: start the clock now
        continue
      }

      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(w)?.getTime() ?? 0

      if (
        !isStale(
          {
            joined: a.joined,
            lastFrame: Math.max(a.seen, pinged),
            unjoinedSince: a.since ?? a.seen,
          },
          now,
          this.limits,
        )
      ) {
        continue
      }

      w.serializeAttachment({ ...a, joined: false, dead: true, pend: 0 })
      await report(this.env, a)
      closeQuietly(w, 1001, 'idle')
      dropped ||= a.joined
    }

    if (dropped) {
      await this.afterDrop(now)
    }
  }

  /** A joined socket is gone without a leave: tell the others, keep the room for a while (it may come back). */
  private async afterDrop(now: number, except?: WebSocket) {
    this.store.setMeta('lastDrop', String(now))
    const left = this.joined(except)

    for (const w of left) {
      send(w, membersFrame(left.length))
    }

    if (!left.length) {
      await this.ctx.storage.setAlarm(now + EMPTY_TTL_MS)
    }
  }

  /** Nobody is joined: delete the room now, or later if someone dropped a moment ago (a sleeping phone may come back). */
  private async settle(now: number) {
    if (this.joined().length) {
      return
    }

    const drop = Number(this.store.meta('lastDrop') ?? 0)

    if (now - drop >= EMPTY_TTL_MS) {
      await this.wipe(now)
    } else {
      await this.ctx.storage.setAlarm(drop + EMPTY_TTL_MS)
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    await this.dropped(ws)
    closeQuietly(ws, code === 1005 || code === 1006 ? 1000 : code, 'closing')
  }
  async webSocketError(ws: WebSocket): Promise<void> {
    await this.dropped(ws)
  }

  private async dropped(ws: WebSocket) {
    const att = ws.deserializeAttachment() as Sock | null

    if (!att || att.dead) {
      return // already handled
    }

    try {
      ws.serializeAttachment({ ...att, joined: false, dead: true, pend: 0 }) // close and error may both arrive
    } catch {
      // closed socket
    }

    await report(this.env, att) // messages the Gate has not heard of yet

    if (att.joined) {
      await this.afterDrop(Date.now(), ws) // not if it left properly or never joined
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now()
    await this.sweep(now)
    await this.settle(now)

    if (this.joined().length) {
      await this.ctx.storage.setAlarm(now + LIVE_SWEEP_MS) // a joined socket may be a ghost: look again
    }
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
