// Entry of a WebSocket upgrade, before any state is touched: subprotocols, room code, origin, the access key, the
// subprotocol to answer with; and the IP key every per-IP limit counts by.
import {
  CLOSE_BAD_ROOM,
  CLOSE_DENIED,
  CLOSE_OLD_CLIENT,
  ERR_BAD_ROOM,
  ERR_ORIGIN,
  ERR_OLD_CLIENT,
  KEY_RE,
  PROTOCOL,
  ROOM_RE,
} from './protocol.ts'

export { KEY_RE }

export const KEY_MAX = 64
export const KEY_MIN = 16 // a shorter RELAY_KEY is refused by the Node relay at startup

export interface Refusal {
  message: string
  code: number
}

/** Header value of Sec-WebSocket-Protocol -> list of offered subprotocols. */
export const offeredProtocols = (header: string | null | undefined): string[] =>
  (header ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

/** The room of the upgrade URL (`/?room=<id>`), upper case; checkEntry tells whether it is a room code. */
export const roomParam = (url: URL) => (url.searchParams.get('room') ?? '').toUpperCase()

/** Checks that cost nothing and touch no state: subprotocol, room code, origin. null = let in.
 *  The access key is checked by `keyCheck` and counted by the AdmissionGate (guessing is throttled per IP). */
export function checkEntry(
  offered: string[],
  room: string,
  origin?: string | null,
  allowedOrigins?: string[],
): Refusal | null {
  if (!offered.includes(PROTOCOL)) {
    return { message: ERR_OLD_CLIENT, code: CLOSE_OLD_CLIENT }
  }

  if (!ROOM_RE.test(room)) {
    return { message: ERR_BAD_ROOM, code: CLOSE_BAD_ROOM }
  }

  if (allowedOrigins?.length && !allowedOrigins.includes(origin ?? '')) {
    return { message: ERR_ORIGIN, code: CLOSE_DENIED }
  }

  return null
}

/** Constant-time comparison for equal-length inputs, with the length folded in; no platform crypto needed. */
export function sameKey(given: string, wanted: string): boolean {
  let d = given.length ^ wanted.length
  const n = Math.max(given.length, wanted.length, KEY_MAX)

  for (let i = 0; i < n; i++) {
    d |= (given.charCodeAt(i) || 0) ^ (wanted.charCodeAt(i) || 0)
  }

  return d === 0
}

/** 'open' = the relay has no key; otherwise whether the offered `k.<key>` matches. */
export type KeyCheck = 'open' | 'ok' | 'bad'

export function keyCheck(offered: string[], relayKey?: string): KeyCheck {
  if (!relayKey) {
    return 'open'
  }

  const given = offered.find(p => p.startsWith('k.'))?.slice(2)

  return given !== undefined && sameKey(given, relayKey) ? 'ok' : 'bad'
}

/** The subprotocol to answer with: walkie-v2, or for another version the first it offered (so it gets a readable
 *  refusal instead of a broken handshake). Never a `k.*` one: the key must not be echoed into response headers. */
export const pickProtocol = (offered: Iterable<string>): string | undefined => {
  const list = [...offered]

  return list.includes(PROTOCOL) ? PROTOCOL : list.find(p => !p.startsWith('k.'))
}

/** A comma list from the environment (ALLOWED_ORIGINS, TRUST_PROXY) -> trimmed items. */
export const commaList = (v: unknown): string[] =>
  String(v ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

/** The key the per-IP limits count by: IPv4 as is, IPv6 by its /64 (one subscriber usually gets a whole /64). */
export function ipKey(ip: string): string {
  const a = ip
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a)

  if (v4) {
    return v4[1]
  }

  if (!a.includes(':')) {
    return a
  }

  const [head, tail] = a.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : [] // no "::" (undefined) or nothing after it: no tail groups
  const groups =
    tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]

  return `${groups
    .slice(0, 4)
    .map(g => (parseInt(g, 16) || 0).toString(16))
    .join(':')}::/64`
}
