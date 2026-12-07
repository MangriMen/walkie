// One WebSocket of the Node relay, from upgrade to close: entry checks and admission, a place among the room's
// sockets, every frame through the core rules (handleFrame), and the Result applied: message budget, frames,
// close, room timers. A drop tells the others and leaves the room to its timer.
import type { IncomingMessage } from 'node:http'
import type { WebSocket } from 'ws'
import { checkEntry, ipKey, keyCheck, offeredProtocols, roomParam } from '../../relay-core/src/entry.ts'
import { type AdmissionGate, TRUSTED_FACTOR, budgetAtt } from '../../relay-core/src/gate.ts'
import { maxSockets, utcDay } from '../../relay-core/src/limits.ts'
import { CLOSE_BUSY, ERR_ROOM_FULL, ERR_TOO_MANY_OPEN, errorFrame, membersFrame } from '../../relay-core/src/protocol.ts'
import { type Result, fanOut, handleFrame, newAtt } from '../../relay-core/src/room.ts'
import { clientIp } from './clientIp.ts'
import type { Config } from './config.ts'
import type { Stats } from './reaper.ts'
import { type Conn, type Rooms, joinedConns } from './rooms.ts'

const send = (ws: WebSocket, o: unknown) => {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o))
}

export function connectionHandler(cfg: Config, gate: AdmissionGate, rooms: Rooms, stats: Stats) {
  const { limits } = cfg
  const roomSockets = maxSockets(limits) // per room, joined or not
  const open = new Map<string, number>() // ip key -> sockets open now (gate.admit counts connection attempts, not these)

  /** A browser sees only "1006" for an HTTP refusal, so: accept, say why, close with a 44xx code. */
  function refuse(ws: WebSocket, message: string, code: number) {
    stats.refused++
    send(ws, errorFrame(message))
    ws.close(code, message.slice(0, 120))
  }

  return function onConnection(ws: WebSocket, req: IncomingMessage) {
    const now = Date.now()
    const id = roomParam(new URL(req.url ?? '/', 'http://x'))
    const offered = offeredProtocols(req.headers['sec-websocket-protocol'])
    const bad = checkEntry(offered, id, req.headers.origin, cfg.origins)
    if (bad) return refuse(ws, bad.message, bad.code)
    const ip = clientIp(req, cfg.proxies)
    const key = keyCheck(offered, cfg.key)
    const busy = gate.admit(ip, id, now, limits, key)
    if (busy) return refuse(ws, busy.message, busy.code)
    if ((rooms.get(id)?.conns.size ?? 0) >= roomSockets) return refuse(ws, ERR_ROOM_FULL, CLOSE_BUSY)
    const ipk = ipKey(ip)
    if ((open.get(ipk) ?? 0) >= cfg.ipSockets * (key === 'ok' ? TRUSTED_FACTOR : 1))
      return refuse(ws, ERR_TOO_MANY_OPEN, CLOSE_BUSY)
    open.set(ipk, (open.get(ipk) ?? 0) + 1)
    stats.connects++

    const room = rooms.open(id)
    // per-IP message budget: the gate is in this process, so every message is reported at once
    const budget = Number.isFinite(limits.ipMsgsDay) ? budgetAtt(gate.msgsLeft(ip, now, limits, key), now) : {}
    const conn: Conn = { ws, att: { ...newAtt(limits, now), ...budget }, last: now, since: now }
    room.conns.add(conn)

    const apply = (res: Result) => {
      const t = Date.now()
      conn.att = res.att.pend
        ? { ...res.att, pend: 0, left: gate.spend(ip, res.att.pend, t, limits, key), day: utcDay(t) }
        : res.att
      fanOut(res, conn, joinedConns(room), (c, m) => send(c.ws, m))
      if (res.close) ws.close(res.close.code, res.close.reason)
      if (res.joined && !rooms.isLive(id, room)) return ws.close(1001, 'room closed') // wiped while we were joining
      if (res.joined) rooms.keep(room)
      if (res.left) {
        conn.since = Date.now()
        rooms.afterEmpty(id, room)
      }
    }

    ws.on('message', (data, isBinary) => {
      if (isBinary) return // the app never sends binary: it does not keep a socket alive either
      conn.last = Date.now()
      try {
        apply(
          handleFrame(data.toString(), conn.att, {
            store: room.store,
            room: id,
            others: joinedConns(room, conn).length,
            limits,
            now: conn.last,
          }),
        )
      } catch (err) {
        // a bug in the rules must cost this socket, not the process (every room lives in its memory)
        console.error('frame handling failed:', err)
        ws.close(1011, 'server error')
      }
    })
    ws.on('close', () => {
      const n = (open.get(ipk) ?? 1) - 1
      if (n > 0) open.set(ipk, n)
      else open.delete(ipk)
      room.conns.delete(conn)
      if (conn.att.joined) {
        room.lastDrop = Date.now()
        const left = joinedConns(room)
        for (const c of left) send(c.ws, membersFrame(left.length))
        rooms.afterEmpty(id, room)
      } else rooms.forgetIfUnused(id, room)
    })
    ws.on('error', () => ws.terminate())
  }
}
