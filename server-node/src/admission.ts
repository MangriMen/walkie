// Who gets in, for the Node relay: the entry checks (protocol, room id, origin), the admission gate, the room's socket
// cap and the per-IP cap on open sockets. A refused socket is told why and closed.
import type { IncomingMessage } from 'node:http'

import type { WebSocket } from 'ws'

import {
  type KeyCheck,
  checkEntry,
  ipKey,
  keyCheck,
  offeredProtocols,
  roomParam,
} from '../../relay-core/src/entry.ts'
import { type AdmissionGate, TRUSTED_FACTOR } from '../../relay-core/src/gate.ts'
import { maxSockets } from '../../relay-core/src/limits.ts'
import {
  CLOSE_BUSY,
  ERR_ROOM_FULL,
  ERR_TOO_MANY_OPEN,
  errorFrame,
} from '../../relay-core/src/protocol.ts'
import { clientIp } from './clientIp.ts'
import type { Config } from './config.ts'
import type { Stats } from './reaper.ts'
import { type Rooms, sendJson } from './rooms.ts'

/** Who an admitted socket is. */
export interface Entry {
  /** The room id. */
  id: string
  ip: string
  key: KeyCheck
  /** What the per-IP limits count by. */
  ipk: string
}

export interface Admission {
  /** The checks in order; an admitted socket counts as open for its IP until release(). null = refused. */
  admit(ws: WebSocket, req: IncomingMessage, now: number): Entry | null
  /** One socket fewer for this IP (the admitted socket closed). */
  release(ipk: string): void
}

export function createAdmission(
  cfg: Config,
  gate: AdmissionGate,
  rooms: Rooms,
  stats: Stats,
): Admission {
  const { limits } = cfg
  const roomSockets = maxSockets(limits) // per room, joined or not
  const open = new Map<string, number>() // ip key -> sockets open now (gate.admit counts connection attempts, not these)

  /** A browser sees only "1006" for an HTTP refusal, so: accept, say why, close with a 44xx code. */
  function refuse(ws: WebSocket, message: string, code: number): null {
    stats.refused++
    sendJson(ws, errorFrame(message))
    ws.close(code, message.slice(0, 120))

    return null
  }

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

    open.set(ipk, (open.get(ipk) ?? 0) + 1)

    return { id, ip, key, ipk }
  }

  function release(ipk: string) {
    const n = (open.get(ipk) ?? 1) - 1

    if (n > 0) {
      open.set(ipk, n)
    } else {
      open.delete(ipk)
    }
  }

  return { admit, release }
}
