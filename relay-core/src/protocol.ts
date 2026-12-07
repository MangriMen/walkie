// Walkie relay protocol v2: the relay never sees message text. Clients encrypt (see app/src/crypto.ts) and the
// relay stores and forwards opaque payloads `c` (base64 of iv + AES-GCM ciphertext).
//
//   client -> {"type":"join","room":"<26 chars>","uid":<sender tag>,"lastSeenId":0,"epoch":"..."}
//   server -> {"type":"joined","room":"...","epoch":"...","members":2}, then the backlog after lastSeenId, then live
//             ("truncated":true is added when messages between lastSeenId and the backlog are no longer kept)
//   server -> {"type":"members","members":3}  (to the others when somebody joins, leaves or drops; clients may ignore it)
//   client -> {"type":"say","c":"<base64>","cid":5}      client -> {"type":"leave"}    client -> {"type":"ping"}
//   server -> {"type":"msg","id":7,"uid":<sender tag>,"c":"<base64>","ts":1700000000,"cid":5}
//   server -> {"type":"error","message":"..."}  (a refusal is: accept, send error, close with a 44xx code)
//
// The room is chosen in the URL (`/?room=<id>`) and again in `join`; the id is a hash of the room secret.
// Subprotocols: `walkie-v2` (required) and `k.<key>` (optional access key of the relay). The relay never echoes a
// `k.*` subprotocol back, so the key does not show up in response headers.
// Every frame but a ping costs a token of the connection (join and leave too); a connection refused for speed
// STRIKES_MAX times is closed. Sockets silent for idleMs (the app pings every 10 s) or not joined for unjoinedMs
// are dropped by the adapters.

export const PROTOCOL = 'walkie-v2'
export const ROOM_RE = /^[A-Z0-9]{26}$/
export const PING = '{"type":"ping"}'
export const PONG = '{"type":"pong"}'
export const KEY_MAX = 64
export const KEY_MIN = 16 // a shorter RELAY_KEY is refused by the Node relay at startup
export const KEY_RE = /^[A-Za-z0-9._~-]{1,64}$/ // what the app accepts as a key (a valid subprotocol token)
export const STRIKES_MAX = 20 // 'slow down' refusals before the connection is closed

export const CLOSE_BAD_ROOM = 4400
export const CLOSE_DENIED = 4401
export const CLOSE_OLD_CLIENT = 4426
export const CLOSE_BUSY = 4429
export const IP_DAY_LIMIT = 'daily limit for your address' // a say refused by the per-IP budget (the socket stays)

export interface Limits {
  maxRoomUsers: number // people in one room
  maxFrame: number // characters in one client frame; more closes the socket (1009)
  maxCipher: number // characters in the base64 payload of one message; more is refused, never cut
  maxRoomMsgsDay: number // messages per room per UTC day
  history: number // messages a new member receives
  sayBurst: number // per connection: this many at once (resends after a reconnect), then sayRate per second
  sayRate: number
  ipConnects10min: number // connections from one IP per 10 minutes
  ipRooms10min: number // different rooms joined from one IP per 10 minutes
  dailyConnectCap: number // connections for the whole relay per UTC day
  ipMsgsDay: number // chat messages from one IP (IPv6: /64) per UTC day, all rooms together; x TRUSTED_FACTOR with a valid key
  idleMs: number // a socket silent this long is dropped (the app pings every 10 s)
  unjoinedMs: number // a socket that is not in the room this long is dropped
}

export const DEFAULT_LIMITS: Limits = {
  maxRoomUsers: 20,
  maxFrame: 4096,
  maxCipher: 3200,
  maxRoomMsgsDay: 1500,
  history: 100,
  sayBurst: 5,
  sayRate: 2,
  ipConnects10min: 60,
  ipRooms10min: 10,
  dailyConnectCap: 20000,
  ipMsgsDay: 3000,
  idleMs: 45000,
  unjoinedMs: 15000,
}

/** Limits from a name -> value source (wrangler [vars], process.env) with the defaults for what is missing. */
export function limitsFrom(get: (name: string) => unknown): Limits {
  const names: Record<keyof Limits, string> = {
    maxRoomUsers: 'MAX_ROOM_USERS',
    maxFrame: 'MAX_FRAME_BYTES',
    maxCipher: 'MAX_CIPHER',
    maxRoomMsgsDay: 'MAX_ROOM_MSGS_DAY',
    history: 'HISTORY',
    sayBurst: 'SAY_BURST',
    sayRate: 'SAY_RATE',
    ipConnects10min: 'IP_CONNECTS_10MIN',
    ipRooms10min: 'IP_ROOMS_10MIN',
    dailyConnectCap: 'DAILY_CONNECT_CAP',
    ipMsgsDay: 'IP_MSGS_DAY',
    idleMs: 'IDLE_MS',
    unjoinedMs: 'UNJOINED_MS',
  }
  const out = { ...DEFAULT_LIMITS }
  for (const k of Object.keys(names) as (keyof Limits)[]) {
    const n = Number(get(names[k]))
    if (Number.isFinite(n) && n > 0) out[k] = n
  }
  return out
}

/** Per-connection state. Plain data: the Cloudflare adapter keeps it in a WebSocket attachment across hibernation. */
export interface Att {
  joined: boolean
  uid: number
  tokens: number
  at: number // ms of the last refill
  strikes?: number // 'slow down' refusals so far (missing in attachments of older versions)
  // Per-IP daily message budget (missing = no budget). The adapter sets `left` from the Gate's count for the IP when
  // the socket opens; the core spends it and counts `pend` (messages the Gate has not heard of yet); the adapter
  // reports `pend` to the Gate now and then (see needsSync) and takes the fresh `left` back.
  left?: number
  pend?: number
  day?: string // UTC day `left` belongs to
}

export interface StoredMsg {
  id: number
  uid: number
  c: string
  ts: number
  cid: number | null
}

export const wire = (m: StoredMsg) => ({
  type: 'msg',
  id: m.id,
  uid: m.uid,
  c: m.c,
  ts: m.ts,
  ...(m.cid === null ? {} : { cid: m.cid }),
})

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10)

export const membersFrame = (members: number) => ({ type: 'members', members })

/** The adapters drop a socket that went silent (dead link, sleeping phone) or does not join. */
export const isStale = (joined: boolean, lastFrame: number, unjoinedSince: number, now: number, limits: Limits) =>
  now - lastFrame > limits.idleMs || (!joined && now - unjoinedSince > limits.unjoinedMs)

/** Constant-time comparison for equal-length inputs, with the length folded in; no platform crypto needed. */
export function sameKey(given: string, wanted: string): boolean {
  let d = given.length ^ wanted.length
  const n = Math.max(given.length, wanted.length, KEY_MAX)
  for (let i = 0; i < n; i++) d |= (given.charCodeAt(i) || 0) ^ (wanted.charCodeAt(i) || 0)
  return d === 0
}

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

/** Checks that cost nothing and touch no state: subprotocol, room code, origin. null = let in.
 *  The access key is checked by `keyCheck` and counted by the AdmissionGate (guessing is throttled per IP). */
export function checkEntry(offered: string[], room: string, origin?: string | null, allowedOrigins?: string[]): Refusal | null {
  if (!offered.includes(PROTOCOL)) return { message: 'update the app', code: CLOSE_OLD_CLIENT }
  if (!ROOM_RE.test(room)) return { message: 'bad room code', code: CLOSE_BAD_ROOM }
  if (allowedOrigins?.length && !allowedOrigins.includes(origin ?? ''))
    return { message: 'origin not allowed', code: CLOSE_DENIED }
  return null
}

/** 'open' = the relay has no key; otherwise whether the offered `k.<key>` matches. */
export type KeyCheck = 'open' | 'ok' | 'bad'
export function keyCheck(offered: string[], relayKey?: string): KeyCheck {
  if (!relayKey) return 'open'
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
  if (v4) return v4[1]
  if (!a.includes(':')) return a
  const [head, tail] = a.split('::')
  const h = head ? head.split(':') : []
  const t = tail === undefined ? [] : tail ? tail.split(':') : []
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return `${groups
    .slice(0, 4)
    .map(g => (parseInt(g, 16) || 0).toString(16))
    .join(':')}::/64`
}
