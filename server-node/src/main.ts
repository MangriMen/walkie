// Walkie relay for Node (>= 22.18, runs .ts directly) and Bun: `node src/main.ts`, `bun src/main.ts`.
// The composition root: configuration (config.ts, environment in README.md), the admission gate, the rooms in
// memory, a WebSocket server on an HTTP server, the reaper, and a clean stop. The rules are in ../../relay-core.
import { createServer, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

import { WebSocketServer } from 'ws'

import { pickProtocol } from '../../relay-core/src/entry.ts'
import { AdmissionGate } from '../../relay-core/src/gate.ts'
import { loadConfig } from './config.ts'
import { connectionHandler } from './connection.ts'
import { newStats, startReaper } from './reaper.ts'
import { Rooms } from './rooms.ts'
import { httpHandler } from './static.ts'

const cfg = loadConfig()
const rooms = new Rooms(cfg.limits.history)
const stats = newStats()

const wss = new WebSocketServer({
  noServer: true,
  perMessageDeflate: false,
  maxPayload: cfg.limits.maxFrame * 4 + 1024, // a hard stop for the parser; the exact limit is checked in the core
  // a client of another version still gets its handshake through (the first protocol it offered) and then a readable
  // refusal; a `k.*` (access key) is never echoed back
  handleProtocols: set => pickProtocol(set) ?? false,
})
wss.on('connection', connectionHandler(cfg, new AdmissionGate(), rooms, stats))
startReaper(rooms, cfg.limits, stats, () => wss.clients.size)

const http = createServer(httpHandler(cfg.staticDir))

http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
})

http.listen(cfg.port, cfg.host, () =>
  console.log(
    `walkie relay on ${cfg.host}:${cfg.port}${accessNote()}${cfg.staticDir ? `, serving ${cfg.staticDir}` : ''}`,
  ),
)

/** Who may connect, for the startup line. */
function accessNote(): string {
  if (cfg.key) {
    return ' (access key required)'
  }

  return cfg.open ? ' (open relay, no key)' : ''
}

// Restart / stop: tell the clients (1012 = service restart, they reconnect), then exit.
function shutdown() {
  for (const ws of wss.clients) {
    ws.close(1012, 'restarting')
  }

  http.close()
  setTimeout(() => process.exit(0), 500)
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
