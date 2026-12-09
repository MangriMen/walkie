// Walkie relay on Cloudflare Workers + Durable Objects. The rules are shared with the Node relay
// (packages/relay-core); this package is the Cloudflare adapter. This file is the Worker entry: checks that cost
// nothing, admission by the IP's Gate (gate.ts), then the room's object (room.ts); it exports both classes.
// Protocol: packages/relay-core/src/protocol.ts. The room is chosen in the URL (`/?room=<id>`) because a Durable Object is
// addressed before any WebSocket message arrives; the access key comes in `Sec-WebSocket-Protocol` (proxies and
// log pipelines in front of the relay should not record that header or the query string).
//
// Limits protect the free plan (100k Worker requests / day, 100k Durable Object row writes / day): see README.md.
// Set RELAY_KEY (16+ random characters): without it anyone who finds the address can use the relay. The Node relay
// refuses to run open on the network without a key; here the existing configuration is kept, so it is up to you.
import {
  checkEntry,
  commaList,
  ipKey,
  keyCheck,
  offeredProtocols,
  roomParam,
} from 'walkie-relay-core/entry'
import { BLOCKED, WINDOW_MS } from 'walkie-relay-core/gate'
import { CLOSE_BUSY } from 'walkie-relay-core/protocol'

import type { Env } from './config.ts'
import { gateFor } from './gate.ts'
import { refuse } from './sockets.ts'

export { Gate } from './gate.ts'
export { Room } from './room.ts'

// IPs the Gate refused for guessing keys: further attempts are refused here without a Gate request (per isolate,
// best effort; the Gate stays the authority).
const blockedIps = new Map<string, number>()

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response(env.RELEASE_TAG ? `walkie relay ${env.RELEASE_TAG}\n` : 'walkie relay\n')
    }

    const offered = offeredProtocols(req.headers.get('Sec-WebSocket-Protocol'))
    const room = roomParam(new URL(req.url))
    const bad = checkEntry(offered, room, req.headers.get('Origin'), commaList(env.ALLOWED_ORIGINS))

    if (bad) {
      return refuse(offered, bad.message, bad.code)
    }

    const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
    const now = Date.now()

    if ((blockedIps.get(ipKey(ip)) ?? 0) > now) {
      return refuse(offered, BLOCKED, CLOSE_BUSY)
    }

    const key = keyCheck(offered, env.RELAY_KEY)
    const { refusal, left } = await gateFor(env, ip).admit(ip, room, key)

    if (refusal) {
      if (refusal.message === BLOCKED) {
        if (blockedIps.size > 1000) {
          blockedIps.clear()
        }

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
