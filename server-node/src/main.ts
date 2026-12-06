// Walkie relay for Node (>= 22.18, runs .ts directly) and Bun: `node src/main.ts`, `bun src/main.ts`.
// Rooms live in memory; the rules are in ../../relay-core. Environment:
//   PORT (8766)  HOST (0.0.0.0)  RELAY_KEY (access key, unset = open)  TRUST_PROXY=1 (take the client IP from
//   X-Forwarded-For)  STATIC_DIR (serve a built page over HTTP, for a LAN without internet)
//   and the limits MAX_ROOM_USERS, MAX_FRAME_BYTES, MAX_CIPHER, MAX_ROOM_MSGS_DAY, IP_CONNECTS_10MIN, IP_ROOMS_10MIN, ...
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { AdmissionGate } from '../../relay-core/src/gate.ts'
import { MemoryStore } from '../../relay-core/src/memoryStore.ts'
import { type Att, CLOSE_BUSY, PROTOCOL, checkEntry, limitsFrom, offeredProtocols } from '../../relay-core/src/protocol.ts'
import { type Result, handleFrame, newAtt } from '../../relay-core/src/room.ts'

const env = process.env
const PORT = Number(env.PORT ?? 8766)
const HOST = env.HOST ?? '0.0.0.0'
const KEY = env.RELAY_KEY || undefined
const limits = limitsFrom(n => env[n])
const EMPTY_TTL_MS = 5 * 60 * 1000 // a dropped connection may come back for the history

interface Conn {
  ws: WebSocket
  att: Att
}
interface RoomState {
  store: MemoryStore
  conns: Set<Conn>
  lastDrop: number
  timer?: ReturnType<typeof setTimeout>
}
const rooms = new Map<string, RoomState>()
const gate = new AdmissionGate()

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
  // a client of another version still gets its handshake through (the first protocol it offered) and then a readable refusal
  handleProtocols: set => (set.has(PROTOCOL) ? PROTOCOL : (set.values().next().value ?? false)),
})

/** A browser sees only "1006" for an HTTP refusal, so: accept, say why, close with a 44xx code. */
function refuse(ws: WebSocket, message: string, code: number) {
  send(ws, { type: 'error', message })
  ws.close(code, message.slice(0, 120))
}

function clientIp(req: IncomingMessage): string {
  // the last address of X-Forwarded-For is the one our own proxy appended; the first ones are the client's claim
  const fwd = env.TRUST_PROXY === '1' ? (String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() ?? '') : ''
  return fwd || req.socket.remoteAddress || 'unknown'
}

function onConnection(ws: WebSocket, req: IncomingMessage) {
  const url = new URL(req.url ?? '/', 'http://x')
  const id = (url.searchParams.get('room') ?? '').toUpperCase()
  const bad = checkEntry(offeredProtocols(req.headers['sec-websocket-protocol']), id, KEY)
  if (bad) return refuse(ws, bad.message, bad.code)
  const busy = gate.admit(clientIp(req), id, Date.now(), limits)
  if (busy) return refuse(ws, busy, CLOSE_BUSY)

  let r = rooms.get(id)
  if (!r) rooms.set(id, (r = { store: new MemoryStore(limits.history), conns: new Set(), lastDrop: 0 }))
  const room = r
  const conn: Conn = { ws, att: newAtt(limits, Date.now()) }
  room.conns.add(conn)

  const apply = (res: Result) => {
    conn.att = res.att
    for (const m of res.self) send(ws, m)
    if (res.all.length) for (const c of joinedConns(room)) for (const m of res.all) send(c.ws, m)
    if (res.close) ws.close(res.close.code, res.close.reason)
    if (res.joined && rooms.get(id) !== room) return ws.close(1001, 'room closed') // wiped while we were joining
    if (res.joined) {
      clearTimeout(room.timer)
      room.timer = undefined
    }
    if (res.left) afterEmpty(id, room)
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary) return
    apply(handleFrame(data.toString(), conn.att, { store: room.store, room: id, others: joinedConns(room, conn).length, limits, now: Date.now() }))
  })
  const gone = () => {
    room.conns.delete(conn)
    if (conn.att.joined) {
      room.lastDrop = Date.now()
      afterEmpty(id, room)
    } else if (!room.conns.size && !room.timer && rooms.get(id) === room && !room.store.since(0, 1).length) rooms.delete(id)
  }
  ws.on('close', gone)
  ws.on('error', () => ws.terminate())
}
wss.on('connection', onConnection)

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' }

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
  const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]))
  let file = join(dir, path.endsWith(sep) || path === '/' ? 'index.html' : path)
  if (!file.startsWith(join(dir))) file = join(dir, 'index.html')
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
}
http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
})
http.listen(PORT, HOST, () => console.log(`walkie relay on ${HOST}:${PORT}${KEY ? ' (access key required)' : ''}${env.STATIC_DIR ? `, serving ${env.STATIC_DIR}` : ''}`))
