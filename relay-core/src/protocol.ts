// Walkie relay protocol v2: the relay never sees message text. Clients encrypt (see app/src/crypto.ts) and the
// relay stores and forwards opaque payloads `c` (base64 of iv + AES-GCM ciphertext).
//
//   client -> {"type":"join","room":"<26 chars>","uid":<sender tag>,"lastSeenId":0,"epoch":"..."}
//   server -> {"type":"joined","room":"...","epoch":"...","members":2}, then the backlog after lastSeenId, then live
//   client -> {"type":"say","c":"<base64>","cid":5}      client -> {"type":"leave"}    client -> {"type":"ping"}
//   server -> {"type":"msg","id":7,"uid":<sender tag>,"c":"<base64>","ts":1700000000,"cid":5}
//   server -> {"type":"error","message":"..."}  (a refusal is: accept, send error, close with a 44xx code)
//
// The room is chosen in the URL (`/?room=<id>`) and again in `join`; the id is a hash of the room secret.
// Subprotocols: `walkie-v2` (required) and `k.<key>` (optional access key of the relay).

export const PROTOCOL = 'walkie-v2'
export const ROOM_RE = /^[A-Z0-9]{26}$/
export const PING = '{"type":"ping"}'
export const PONG = '{"type":"pong"}'
export const KEY_MAX = 64

export const CLOSE_BAD_ROOM = 4400
export const CLOSE_DENIED = 4401
export const CLOSE_OLD_CLIENT = 4426
export const CLOSE_BUSY = 4429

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
}

export interface StoredMsg {
  id: number
  uid: number
  c: string
  ts: number
  cid: number | null
}

export const wire = (m: StoredMsg) => ({ type: 'msg', id: m.id, uid: m.uid, c: m.c, ts: m.ts, ...(m.cid === null ? {} : { cid: m.cid }) })

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10)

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
  (header ?? '').split(',').map(s => s.trim()).filter(Boolean)

/** Checks that cost nothing and touch no state. null = let in. */
export function checkEntry(offered: string[], room: string, relayKey?: string): Refusal | null {
  if (!offered.includes(PROTOCOL)) return { message: 'update the app', code: CLOSE_OLD_CLIENT }
  if (relayKey) {
    const given = offered.find(p => p.startsWith('k.'))?.slice(2)
    if (given === undefined || !sameKey(given, relayKey)) return { message: 'access denied', code: CLOSE_DENIED }
  }
  if (!ROOM_RE.test(room)) return { message: 'bad room code', code: CLOSE_BAD_ROOM }
  return null
}
