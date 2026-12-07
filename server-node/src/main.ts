// Walkie relay for Node (>= 22.18, runs .ts directly) and Bun: `node src/main.ts`, `bun src/main.ts`.
// Rooms live in memory; the rules are in ../../relay-core. Environment (see README.md):
//   PORT (8766)  HOST  RELAY_KEY (access key, 16+ characters)  OPEN_RELAY=1 (no key, open to the network; without
//   a key and without it the relay listens on 127.0.0.1 only)  TRUST_PROXY (proxy IPs whose X-Forwarded-For is
//   believed; 1 = loopback)  ALLOWED_ORIGINS (comma list, empty = any)  STATIC_DIR (serve a built page over HTTP)
//   and the limits MAX_ROOM_USERS, MAX_FRAME_BYTES, MAX_CIPHER, MAX_ROOM_MSGS_DAY, IP_CONNECTS_10MIN, IP_ROOMS_10MIN,
//   DAILY_CONNECT_CAP and IP_MSGS_DAY (both off unless set), ...
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { AdmissionGate } from '../../relay-core/src/gate.ts'
import { type DayCount, MemoryStore } from '../../relay-core/src/memoryStore.ts'
import {
  type Att,
  CLOSE_BUSY,
  KEY_MIN,
  KEY_RE,
  checkEntry,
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
import { TYPES, staticFile } from './static.ts'

const env = process.env
const PORT = Number(env.PORT ?? 8766)
const KEY = env.RELAY_KEY || undefined
const OPEN = env.OPEN_RELAY === '1'
const LOOPBACK = ['127.0.0.1', '::1', 'localhost']
const ORIGINS = commaList(env.ALLOWED_ORIGINS)
const limits = limitsFrom(n => env[n])
if (!env.DAILY_CONNECT_CAP) limits.dailyConnectCap = Infinity // a shared cap only makes sense for a quota (Cloudflare)
if (!env.IP_MSGS_DAY) limits.ipMsgsDay = Infinity // the same for the per-IP message budget
const EMPTY_TTL_MS = 5 * 60 * 1000 // a dropped connection may come back for the history
const MAX_BUFFERED = 1 << 20 // a reader this far behind is dropped
const SWEEP_MS = Math.min(30000, Math.max(250, limits.unjoinedMs / 2))
const MAX_SOCKETS = 2 * limits.maxRoomUsers // per room, joined or not

if (KEY && (KEY.length < KEY_MIN || !KEY_RE.test(KEY))) {
  console.error(`RELAY_KEY must be ${KEY_MIN}-64 characters of A-Z a-z 0-9 . _ ~ - (the app sends it as a subprotocol)`)
  process.exit(1)
}
let HOST = env.HOST
if (!KEY && !OPEN) {
  if (HOST && !LOOPBACK.includes(HOST)) {
    console.error(
      `HOST=${HOST} without RELAY_KEY: set RELAY_KEY (${KEY_MIN}+ characters) or OPEN_RELAY=1 for a relay open to everyone`,
    )
    process.exit(1)
  }
  HOST ??= '127.0.0.1'
  console.log('No RELAY_KEY: listening on this computer only. For Wi-Fi/LAN set RELAY_KEY (16+ characters) or OPEN_RELAY=1.')
}
HOST ??= '0.0.0.0'

// Proxies whose X-Forwarded-For is believed: TRUST_PROXY=1 = a proxy on this machine, or a comma list of their IPs.
const plainIp = (a: string) => a.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
const PROXIES = env.TRUST_PROXY === '1' ? ['127.0.0.1', '::1'] : commaList(env.TRUST_PROXY).map(plainIp)

interface Conn {
  ws: WebSocket
  att: Att
  last: number // ms of the last frame (the app pings every 10 s)
  since: number // ms since the socket is not in the room (opened, or left)
}
interface RoomState {
  store: MemoryStore
  conns: Set<Conn>
  lastDrop: number
  timer?: ReturnType<typeof setTimeout>
}
const rooms = new Map<string, RoomState>()
const days = new Map<string, DayCount>() // room id -> messages today; outlives a wiped room (leave + join must not reset it)
const gate = new AdmissionGate()
const stats = { connects: 0, refused: 0, idle: 0 }

const send = (ws: WebSocket, o: unknown) => {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o))
}
const joinedConns = (r: RoomState, except?: Conn) => [...r.conns].filter(c => c !== except && c.att.joined)

function wipeIfEmpty(id: string, r: RoomState) {
  clearTimeout(r.timer)
  r.timer = undefined
  if (joinedConns(r).length || rooms.get(id) !== r) return
  rooms.delete(id)
  for (const c of r.conns) c.ws.close(1001, 'room closed') // sockets that never joined must not keep a deleted room alive
}

function afterEmpty(id: string, r: RoomState) {
  if (joinedConns(r).length) return
  clearTimeout(r.timer)
  const wait = r.lastDrop + EMPTY_TTL_MS - Date.now()
  if (wait <= 0) wipeIfEmpty(id, r)
  else r.timer = setTimeout(() => wipeIfEmpty(id, r), wait) // somebody dropped a moment ago: they may come back
}

const wss = new WebSocketServer({
  noServer: true,
  perMessageDeflate: false,
  maxPayload: limits.maxFrame * 4 + 1024, // a hard stop for the parser; the exact limit is checked in the core
  // a client of another version still gets its handshake through (the first protocol it offered) and then a readable
  // refusal; a `k.*` (access key) is never echoed back
  handleProtocols: set => pickProtocol(set) ?? false,
})

/** A browser sees only "1006" for an HTTP refusal, so: accept, say why, close with a 44xx code. */
function refuse(ws: WebSocket, message: string, code: number) {
  stats.refused++
  send(ws, { type: 'error', message })
  ws.close(code, message.slice(0, 120))
}

function clientIp(req: IncomingMessage): string {
  const peer = plainIp(req.socket.remoteAddress ?? '')
  if (!PROXIES.includes(peer)) return peer || 'unknown'
  // the last address of X-Forwarded-For is the one our own proxy appended; the first ones are the client's claim
  const fwd =
    String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .pop()
      ?.trim() ?? ''
  return fwd ? plainIp(fwd) : peer
}

function onConnection(ws: WebSocket, req: IncomingMessage) {
  const now = Date.now()
  const url = new URL(req.url ?? '/', 'http://x')
  const id = (url.searchParams.get('room') ?? '').toUpperCase()
  const offered = offeredProtocols(req.headers['sec-websocket-protocol'])
  const bad = checkEntry(offered, id, req.headers.origin, ORIGINS)
  if (bad) return refuse(ws, bad.message, bad.code)
  const ip = clientIp(req)
  const key = keyCheck(offered, KEY)
  const busy = gate.admit(ip, id, now, limits, key)
  if (busy) return refuse(ws, busy.message, busy.code)
  if ((rooms.get(id)?.conns.size ?? 0) >= MAX_SOCKETS) return refuse(ws, 'room is full', CLOSE_BUSY)
  stats.connects++

  let r = rooms.get(id)
  if (!r) {
    let count = days.get(id)
    if (!count) days.set(id, (count = { day: '', n: 0 }))
    rooms.set(id, (r = { store: new MemoryStore(limits.history, count), conns: new Set(), lastDrop: 0 }))
  }
  const room = r
  // per-IP message budget: the gate is in this process, so every message is reported at once
  const budget = Number.isFinite(limits.ipMsgsDay) ? { left: gate.msgsLeft(ip, now, limits, key), pend: 0, day: utcDay(now) } : {}
  const conn: Conn = { ws, att: { ...newAtt(limits, now), ...budget }, last: now, since: now }
  room.conns.add(conn)

  const apply = (res: Result) => {
    const t = Date.now()
    conn.att = res.att.pend
      ? { ...res.att, pend: 0, left: gate.spend(ip, res.att.pend, t, limits, key), day: utcDay(t) }
      : res.att
    for (const m of res.self) send(ws, m)
    if (res.all.length) for (const c of joinedConns(room)) for (const m of res.all) send(c.ws, m)
    if (res.others?.length) for (const c of joinedConns(room, conn)) for (const m of res.others) send(c.ws, m)
    if (res.close) ws.close(res.close.code, res.close.reason)
    if (res.joined && rooms.get(id) !== room) return ws.close(1001, 'room closed') // wiped while we were joining
    if (res.joined) {
      clearTimeout(room.timer)
      room.timer = undefined
    }
    if (res.left) {
      conn.since = Date.now()
      afterEmpty(id, room)
    }
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) return // the app never sends binary: it does not keep a socket alive either
    conn.last = Date.now()
    apply(
      handleFrame(data.toString(), conn.att, {
        store: room.store,
        room: id,
        others: joinedConns(room, conn).length,
        limits,
        now: conn.last,
      }),
    )
  })
  const gone = () => {
    room.conns.delete(conn)
    if (conn.att.joined) {
      room.lastDrop = Date.now()
      const left = joinedConns(room)
      for (const c of left) send(c.ws, membersFrame(left.length))
      afterEmpty(id, room)
    } else if (!room.conns.size && !room.timer && rooms.get(id) === room && !room.store.since(0, 1).length) rooms.delete(id)
  }
  ws.on('close', gone)
  ws.on('error', () => ws.terminate())
}
wss.on('connection', onConnection)

// Dead links (no close ever arrives), sockets that never join, readers that do not read: dropped, so ghosts cannot
// fill a room or keep it from being wiped. `close` then runs as for any drop.
setInterval(() => {
  const now = Date.now()
  for (const r of rooms.values())
    for (const c of r.conns)
      if (isStale(c.att.joined, c.last, c.since, now, limits) || c.ws.bufferedAmount > MAX_BUFFERED) {
        stats.idle++
        c.ws.terminate()
      }
  const today = utcDay(now)
  for (const [id, d] of days) if (d.day !== today && !rooms.has(id)) days.delete(id)
}, SWEEP_MS).unref()

// Counters only: no keys, rooms or addresses in the log.
setInterval(
  () => {
    console.log(
      `stats: open=${wss.clients.size} rooms=${rooms.size} connects=${stats.connects} refused=${stats.refused} idle=${stats.idle}`,
    )
    Object.assign(stats, { connects: 0, refused: 0, idle: 0 })
  },
  10 * 60 * 1000,
).unref()

const http = createServer(async (req, res) => {
  try {
    await serve(req, res)
  } catch {
    if (!res.headersSent) res.writeHead(400)
    res.end()
  }
})
async function serve(req: IncomingMessage, res: ServerResponse) {
  const dir = env.STATIC_DIR
  if (!dir || (req.method !== 'GET' && req.method !== 'HEAD')) {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('walkie relay\n')
    return
  }
  const file = staticFile(dir, req.url ?? '/')
  try {
    if (!file) throw new Error('outside')
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
}
http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
})
http.listen(PORT, HOST, () =>
  console.log(
    `walkie relay on ${HOST}:${PORT}${KEY ? ' (access key required)' : OPEN ? ' (open relay, no key)' : ''}${env.STATIC_DIR ? `, serving ${env.STATIC_DIR}` : ''}`,
  ),
)

// Restart / stop: tell the clients (1012 = service restart, they reconnect), then exit.
function shutdown() {
  for (const ws of wss.clients) ws.close(1012, 'restarting')
  http.close()
  setTimeout(() => process.exit(0), 500)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
