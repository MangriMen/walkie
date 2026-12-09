// Limits of the relay, their defaults and environment names, and the clock rules built on them: the UTC day the
// daily limits count by, when a socket is stale, how long an empty room is kept.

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
  maxRoomMsgsDay: 5000,
  history: 100,
  sayBurst: 5,
  sayRate: 2,
  ipConnects10min: 60,
  ipRooms10min: 10,
  dailyConnectCap: 20000,
  ipMsgsDay: 5000,
  idleMs: 45000,
  unjoinedMs: 15000,
}

export const STRIKES_MAX = 20 // 'slow down' refusals before the connection is closed
export const EMPTY_TTL_MS = 5 * 60 * 1000 // a room nobody is in is kept this long after a drop (they may come back)
export const LIVE_SWEEP_MS = 5 * 60 * 1000 // while someone is joined, a platform that sleeps between frames wakes this often to drop dead links

/** Sockets in one room, joined or not: the cap that keeps unjoined ghosts from crowding a room. */
export const maxSockets = (limits: Limits) => 2 * limits.maxRoomUsers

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

    if (Number.isFinite(n) && n > 0) {
      out[k] = n
    }
  }

  return out
}

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10)

export const nextUtcMidnight = (now: number) => {
  const d = new Date(now)

  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

/** What the stale check looks at: whether the socket joined, ms of its last frame, ms since it is not in the room. */
export interface Liveness {
  joined: boolean
  lastFrame: number
  unjoinedSince: number
}

/** The adapters drop a socket that went silent (dead link, sleeping phone) or does not join. */
export const isStale = (
  { joined, lastFrame, unjoinedSince }: Liveness,
  now: number,
  limits: Limits,
) => now - lastFrame > limits.idleMs || (!joined && now - unjoinedSince > limits.unjoinedMs)
