// One WebSocket of the Node relay, from upgrade to close: entry checks and admission, a place among the room's
// sockets, every frame through the core rules (handleFrame), and the Result applied: message budget, frames,
// close, room timers. A drop tells the others and leaves the room to its timer.
import type { IncomingMessage } from 'node:http'
import type { WebSocket } from 'ws'
import { type KeyCheck, checkEntry, ipKey, keyCheck, offeredProtocols, roomParam } from '../../relay-core/src/entry.ts'
import { type AdmissionGate, TRUSTED_FACTOR, budgetAtt } from '../../relay-core/src/gate.ts'
import { maxSockets, utcDay } from '../../relay-core/src/limits.ts'
import { CLOSE_BUSY, ERR_ROOM_FULL, ERR_TOO_MANY_OPEN, errorFrame, membersFrame } from '../../relay-core/src/protocol.ts'
import { type Result, fanOut, handleFrame, newAtt } from '../../relay-core/src/room.ts'
import { clientIp } from './clientIp.ts'
import type { Config } from './config.ts'
import type { Stats } from './reaper.ts'
import { type Conn, type Rooms, joinedConns } from './rooms.ts'

/** Who an admitted socket is. */
interface Entry {
  /** The room id. */
  id: string
  ip: string
  key: KeyCheck
  /** What the per-IP limits count by. */
  ipk: string
}

const send = (ws: WebSocket, o: unknown) => {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(o))
  }
}

// oxlint-disable-next-line eslint/max-lines-per-function -- a factory: the shared state and short inner functions live in one closure
export function connectionHandler(cfg: Config, gate: AdmissionGate, rooms: Rooms, stats: Stats) {
  const { limits } = cfg
  const roomSockets = maxSockets(limits) // per room, joined or not
  const open = new Map<string, number>() // ip key -> sockets open now (gate.admit counts connection attempts, not these)

  /** A browser sees only "1006" for an HTTP refusal, so: accept, say why, close with a 44xx code. */
  function refuse(ws: WebSocket, message: string, code: number): null {
    stats.refused++
    send(ws, errorFrame(message))
    ws.close(code, message.slice(0, 120))

    return null
  }

  /** The entry checks, the admission gate and the socket caps; null = refused (the socket is told why and closed). */
  function admit(ws: WebSocket, req: IncomingMessage, now: number): Entry | null {
    const id = roomParam(new URL(req.url ?? '/', 'http://x'))
    const offered = offeredProtocols(req.headers['sec-websocket-protocol'])
    const bad = checkEntry(offered, id, req.headers.origin, cfg.origins)

    if (bad) {
      return refuse(ws, bad.message, bad.code)
    }

    const ip = clientIp(req, cfg.proxies)
    const key = keyCheck(offered, cfg.key)
    const busy = gate.admit(ip, id, now, limits, key)

    if (busy) {
      return refuse(ws, busy.message, busy.code)
    }

    if ((rooms.get(id)?.conns.size ?? 0) >= roomSockets) {
      return refuse(ws, ERR_ROOM_FULL, CLOSE_BUSY)
    }

    const ipk = ipKey(ip)

    if ((open.get(ipk) ?? 0) >= cfg.ipSockets * (key === 'ok' ? TRUSTED_FACTOR : 1)) {
      return refuse(ws, ERR_TOO_MANY_OPEN, CLOSE_BUSY)
    }

    return { id, ip, key, ipk }
  }

  /** One socket fewer for this IP. */
  function closed(ipk: string) {
    const n = (open.get(ipk) ?? 1) - 1

    if (n > 0) {
      open.set(ipk, n)
    } else {
      open.delete(ipk)
    }
  }

  /** The admitted socket in its room: frames through the core rules until it closes. */
  function serve(ws: WebSocket, { id, ip, key, ipk }: Entry, now: number) {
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

      if (res.close) {
        ws.close(res.close.code, res.close.reason)
      }

      if (res.joined && !rooms.isLive(id, room)) {
        return ws.close(1001, 'room closed') // wiped while we were joining
      }

      if (res.joined) {
        rooms.keep(room)
      }

      if (res.left) {
        conn.since = Date.now()
        rooms.afterEmpty(id, room)
      }
    }

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        return // the app never sends binary: it does not keep a socket alive either
      }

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
      closed(ipk)
      room.conns.delete(conn)

      if (!conn.att.joined) {
        return rooms.forgetIfUnused(id, room)
      }

      room.lastDrop = Date.now()
      const left = joinedConns(room)

      for (const c of left) {
        send(c.ws, membersFrame(left.length))
      }

      rooms.afterEmpty(id, room)
    })

    ws.on('error', () => ws.terminate())
  }

  return function onConnection(ws: WebSocket, req: IncomingMessage) {
    const now = Date.now()
    const entry = admit(ws, req, now)

    if (!entry) {
      return
    }

    open.set(entry.ipk, (open.get(entry.ipk) ?? 0) + 1)
    stats.connects++
    serve(ws, entry, now)
  }
}
