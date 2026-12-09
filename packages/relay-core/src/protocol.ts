// Walkie relay protocol v2: the relay never sees message text. Clients encrypt (see apps/app/src/features/room/model/crypto.ts) and the
// relay stores and forwards opaque payloads `c` (base64 of iv + AES-GCM ciphertext).
//
//   client -> {"type":"join","room":"<26 chars>","uid":<sender tag>,"lastSeenId":0,"epoch":"..."}
//   server -> {"type":"joined","room":"...","epoch":"...","members":2}, then the backlog after lastSeenId, then live
//             ("truncated":true is added when messages between lastSeenId and the backlog are no longer kept;
//             "left" = messages the room can still take today, "cap" = the room's daily limit; a live `msg` carries
//             "left" too, the backlog does not)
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
//
// This file: the wire (constants, close codes, frames, per-connection state). Limits: limits.ts; entry checks
// (subprotocols, room code, origin, key, IP key): entry.ts; the rules of a room: room.ts; admission: gate.ts.

export const PROTOCOL = 'walkie-v2'
export const ROOM_RE = /^[A-Z0-9]{26}$/
export const PING = '{"type":"ping"}'
export const PONG = '{"type":"pong"}'

/** What the app accepts as an access key (a valid subprotocol token); the Node relay also demands 16+ (entry.ts). */
export const KEY_RE = /^[A-Za-z0-9._~-]{1,64}$/

// Refusals the client must not retry (the others, 'room is full' and the limits, are retried with backoff).
export const ERR_BAD_ROOM = 'bad room code'
export const ERR_DENIED = 'access denied'
export const ERR_OLD_CLIENT = 'update the app'

// The other refusals a person can see (the app translates every message of CLIENT_MESSAGES: i18n 'srv.<message>').
export const ERR_SLOW = 'slow down'
export const ERR_ROOM_FULL = 'room is full'
export const ERR_BAD_MESSAGE = 'bad message'
export const ERR_TOO_LONG = 'message too long'
export const ERR_ROOM_LIMIT = 'room limit reached for today'
export const ERR_ORIGIN = 'origin not allowed'
export const ERR_RELAY_FULL = 'relay is full for today, try again tomorrow'
export const ERR_TOO_MANY_CONNECTS = 'too many connections, wait a few minutes'
export const ERR_TOO_MANY_ROOMS = 'too many rooms, wait a few minutes'
export const ERR_TOO_MANY_OPEN = 'too many open connections'
export const ERR_BLOCKED = 'too many attempts, wait a few minutes' // refused for guessing keys (CLOSE_BUSY)
export const ERR_SERVER = 'server error' // close reason when the relay failed on a frame (Node relay, code 1011)

export const CLOSE_BAD_ROOM = 4400
export const CLOSE_DENIED = 4401
export const CLOSE_OLD_CLIENT = 4426
export const CLOSE_BUSY = 4429
export const IP_DAY_LIMIT = 'daily limit for your address' // a say refused by the per-IP budget (the socket stays)

/** Every message the relay sends in an error frame or a refusal. */
export const CLIENT_MESSAGES: readonly string[] = [
  ERR_BAD_ROOM,
  ERR_DENIED,
  ERR_OLD_CLIENT,
  ERR_SLOW,
  ERR_ROOM_FULL,
  ERR_BAD_MESSAGE,
  ERR_TOO_LONG,
  ERR_ROOM_LIMIT,
  ERR_ORIGIN,
  ERR_RELAY_FULL,
  ERR_TOO_MANY_CONNECTS,
  ERR_TOO_MANY_ROOMS,
  ERR_TOO_MANY_OPEN,
  IP_DAY_LIMIT,
  ERR_BLOCKED,
  ERR_SERVER,
]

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

export const membersFrame = (members: number) => ({ type: 'members', members })

export const errorFrame = (message: string) => ({ type: 'error', message })
/** A daily budget is used up (sent after the last message it allowed; `joined` carries it as `limit`): nothing more goes through today. */
export const limitFrame = (message: string) => ({ type: 'limit', message })
/** The refusals that last until the UTC day ends. */
export const LIMIT_MESSAGES: readonly string[] = [ERR_ROOM_LIMIT, IP_DAY_LIMIT]
