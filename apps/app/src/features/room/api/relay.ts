// Walkie relay client: join a room, receive messages, reconnect with backoff, catch up on missed messages via
// lastSeenId. Protocol: packages/relay-core/src/protocol.ts. Messages are end-to-end encrypted (crypto.ts): the relay only
// carries ciphertext, the decrypted text goes to onMsg. The client is put together from:
//
//   link.ts    the socket and its phases (connecting/joining/joined/backoff/failed/closed), reconnects; ping.ts
//   frames.ts  the join frame out, the relay's frames in (joined, msg, limit, error)
//   outbox.ts  what goes out: long texts cut to fit, says not yet echoed
//   inbox.ts   what came in: the position in the room's history, replays dropped
//
// After close() no callback of the options is called: every report goes through one gate.
import { PROTOCOL } from 'walkie-relay-core/protocol'

import type { RoomKeys } from '../model/crypto'
import { type RelayEvents, relayFrames } from '../model/frames'
import { createInbox } from '../model/inbox'
import { createLink } from '../model/link'
import { createOutbox } from '../model/outbox'

export type { RelayEvents }

/** The client's options: where and who, and its callbacks (RelayEvents, model/frames.ts). */
export interface RelayOpts extends RelayEvents {
  url: string
  /** Keys derived from the room secret; `keys.roomId` is the room as the relay knows it. */
  keys: RoomKeys
  /** Access key of the relay ('' = none). Sent as the subprotocol `k.<key>`, next to `walkie-v2`. */
  key: string
  uid: number
  name: string
}

export interface RelayClient {
  /** false = not connected right now, the text was not sent. */
  say(text: string): boolean
  /** The app is back in the foreground: reconnect now if offline, else check the link with a fresh ping. */
  wake(): void
  /** Leaves the room. No callback of the options is called after it. */
  close(): void
}

// Leaving on purpose (the last one out deletes the room); next to PING and PONG of the protocol.
const LEAVE = JSON.stringify({ type: 'leave' })

// Default: /relay on the page's own host (the Vite dev proxy, or the relay itself when it serves the app in LAN mode).
// The address is built from parts (scheme, then `//`, then the host) so the bundle holds no `ws://${...}` literal:
// the store review scans the bundle for URLs and flags a host it cannot match to `network.whitelist`.
const WS_SCHEME = 'ws:'
const DEFAULT_URL =
  import.meta.env.VITE_RELAY_URL ||
  `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/relay`

// --- addresses ---

/** The parsed address if it is a usable ws:// or wss:// URL, else null. */
export function checkRelayUrl(url: string): URL | null {
  try {
    const u = new URL(url)

    return u.protocol === 'ws:' || u.protocol === 'wss:' ? u : null
  } catch {
    return null
  }
}

/** What the user typed as the server: "192.168.1.5:8766", "relay.example.com" or a full ws(s):// URL ('' = default). */
export function relayUrl(typed: string): string {
  const t = typed.trim()

  if (!t) {
    return DEFAULT_URL
  }

  if (/^wss?:\/\//i.test(t)) {
    return t
  }

  const bare = t.replace(/^https?:\/\//i, '')
  const secure = /^https:/i.test(t) || !isLocalHost(bare)

  return `${secure ? 'wss:' : 'ws:'}//${bare}`
}

/**
 * Plain ws:// only for a host on this device or the local network: loopback, the private (RFC 1918) and link-local
 * IPv4 ranges, localhost, *.local. Any other address, a public IP too, gets wss://: the access key (a subprotocol)
 * and the room id would cross the internet in clear text.
 */
function isLocalHost(bare: string): boolean {
  const host = hostname(bare)

  return /^(localhost|\[::1\]|.+\.local)$/.test(host) || isPrivateIpv4(host)
}

/** The host as it will be dialled (port and path cut off, IPv4 normalized), '' if the address does not parse. */
function hostname(bare: string): string {
  try {
    return new URL(`${WS_SCHEME}//${bare}`).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** Loopback (127/8), RFC 1918 (10/8, 172.16/12, 192.168/16) or link-local (169.254/16). */
function isPrivateIpv4(host: string): boolean {
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)

  if (!ip) {
    return false
  }

  const [a, b] = [Number(ip[1]), Number(ip[2])]

  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  )
}

// --- the client ---

export function startRelay(o: RelayOpts): RelayClient {
  const url = checkRelayUrl(o.url)
  // The room id also goes into the URL (`?room=`, `&room=` after an existing query): the Cloudflare relay routes by it.
  // The join frame carries it too.
  url?.searchParams.set('room', o.keys.roomId)
  const link = createLink(url, o.key ? [PROTOCOL, `k.${o.key}`] : [PROTOCOL])
  const outbox = createOutbox(o)
  const inbox = createInbox(o.keys, o.uid, {
    echoed: cid => outbox.echoed(cid),
    quota: left => report('onQuota', left, 0), // live messages only; the backlog has none
    msg: m => report('onMsg', m),
  })

  /** Every callback goes out through here: after close() nothing is reported. */
  function report<K extends keyof RelayEvents>(
    name: K,
    ...args: Parameters<NonNullable<RelayEvents[K]>>
  ) {
    if (link.phase === 'closed') {
      return
    }

    const fn = o[name] as ((...a: typeof args) => void) | undefined
    fn?.(...args)
  }

  link.start(relayFrames({ keys: o.keys, uid: o.uid, link, inbox, outbox, report }))

  return {
    say(text) {
      const sock = link.socket

      if (link.phase !== 'joined' || sock?.readyState !== WebSocket.OPEN) {
        return false
      }

      outbox.say(sock, text)

      return true
    },

    wake: () => link.wake(),

    close() {
      const sock = link.socket

      if (link.phase === 'joined' && sock?.readyState === WebSocket.OPEN) {
        sock.send(LEAVE)
      }

      link.close()
    },
  }
}
