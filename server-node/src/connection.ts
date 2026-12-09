// One WebSocket of the Node relay, from upgrade to close: admission (admission.ts), a place among the room's sockets,
// every frame through the core rules (handleFrame), and the Result applied: message budget, frames, close, room
// timers. A drop tells the others and leaves the room to its timer.
import type { IncomingMessage } from 'node:http'

import type { WebSocket } from 'ws'

import { type AdmissionGate, budgetAtt } from '../../relay-core/src/gate.ts'
import { type Limits, utcDay } from '../../relay-core/src/limits.ts'
import { ERR_SERVER, membersFrame } from '../../relay-core/src/protocol.ts'
import { type Result, fanOut, handleFrame, newAtt } from '../../relay-core/src/room.ts'
import { type Admission, type Entry, createAdmission } from './admission.ts'
import type { Config } from './config.ts'
import type { Stats } from './reaper.ts'
import { type Conn, type RoomState, type Rooms, joinedConns, sendJson } from './rooms.ts'

/** What serving a socket works with: the relay's shared parts. */
interface Relay {
  limits: Limits
  gate: AdmissionGate
  rooms: Rooms
  admission: Admission
}

/** One admitted socket in its room. */
interface Served {
  ws: WebSocket
  entry: Entry
  room: RoomState
  conn: Conn
}

export function connectionHandler(cfg: Config, gate: AdmissionGate, rooms: Rooms, stats: Stats) {
  const relay: Relay = {
    limits: cfg.limits,
    gate,
    rooms,
    admission: createAdmission(cfg, gate, rooms, stats),
  }

  return function onConnection(ws: WebSocket, req: IncomingMessage) {
    const now = Date.now()
    const entry = relay.admission.admit(ws, req, now)

    if (!entry) {
      return
    }

    stats.connects++
    serve(relay, ws, entry, now)
  }
}

/** The admitted socket in its room: frames through the core rules until it closes. */
function serve(r: Relay, ws: WebSocket, entry: Entry, now: number) {
  const { limits, gate } = r
  const room = r.rooms.open(entry.id)
  // per-IP message budget: the gate is in this process, so every message is reported at once
  const budget = Number.isFinite(limits.ipMsgsDay)
    ? budgetAtt(gate.msgsLeft(entry.ip, now, limits, entry.key), now)
    : {}
  const conn: Conn = { ws, att: { ...newAtt(limits, now), ...budget }, last: now, since: now }
  room.conns.add(conn)
  const s: Served = { ws, entry, room, conn }

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      return // the app never sends binary: it does not keep a socket alive either
    }

    received(r, s, data.toString())
  })

  ws.on('close', () => closed(r, s))
  ws.on('error', () => ws.terminate())
}

function received(r: Relay, s: Served, raw: string) {
  const { conn, room } = s
  conn.last = Date.now()

  try {
    apply(
      r,
      s,
      handleFrame(raw, conn.att, {
        store: room.store,
        room: s.entry.id,
        others: joinedConns(room, conn).length,
        limits: r.limits,
        now: conn.last,
      }),
    )
  } catch (err) {
    // a bug in the rules must cost this socket, not the process (every room lives in its memory)
    console.error('frame handling failed:', err)
    s.ws.close(1011, ERR_SERVER)
  }
}

/** The Result of one frame: the message budget, the frames out, a close, the room's timers. */
function apply(r: Relay, { ws, entry, room, conn }: Served, res: Result) {
  const t = Date.now()

  conn.att = res.att.pend
    ? {
        ...res.att,
        pend: 0,
        left: r.gate.spend(entry.ip, res.att.pend, t, r.limits, entry.key),
        day: utcDay(t),
      }
    : res.att

  fanOut(res, conn, joinedConns(room), (c, m) => sendJson(c.ws, m))

  if (res.close) {
    ws.close(res.close.code, res.close.reason)
  }

  if (res.joined && !r.rooms.isLive(entry.id, room)) {
    return ws.close(1001, 'room closed') // wiped while we were joining
  }

  if (res.joined) {
    r.rooms.keep(room)
  }

  if (res.left) {
    conn.since = Date.now()
    r.rooms.afterEmpty(entry.id, room)
  }
}

/** The socket closed: one fewer for its IP; a member that was in the room is gone for the others. */
function closed(r: Relay, { entry, room, conn }: Served) {
  r.admission.release(entry.ipk)
  room.conns.delete(conn)

  if (!conn.att.joined) {
    return r.rooms.forgetIfUnused(entry.id, room)
  }

  room.lastDrop = Date.now()
  const left = joinedConns(room)

  for (const c of left) {
    sendJson(c.ws, membersFrame(left.length))
  }

  r.rooms.afterEmpty(entry.id, room)
}
