// Walkie relay client: join a room, receive messages, reconnect with backoff,
// catch up on missed messages via lastSeenId. Protocol: relay-core/src/protocol.ts. Messages are end-to-end
// encrypted (crypto.ts): the relay only carries ciphertext, the decrypted text goes to onMsg.
//
// The link (startRelay) is a small state machine; enter() is the only place the phase changes, and leaving a phase
// cancels its timers:
//
//   phase       event                                   next
//   connecting  socket open                             joining     the join frame goes out
//   connecting  no answer in 8 s                        backoff     "down" is reported (so on every way to backoff)
//   joining     "joined"                                joined      members, limit, quota, "connected"; unsent says go again
//   joining     a refusal ("room is full")              backoff     the refusal stays on screen while retrying
//   any socket  socket closed, a ping unanswered 15 s   backoff
//   backoff     1 s, 2 s, 4 s ... 30 s; "online", the
//               app visible again, wake()               connecting
//   any         a fatal refusal ("access denied", close
//               code 4401), a bad address               failed      no retries; reported on the next tick
//   any         close()                                 closed      nothing is reported after it, ever
//
// Only the socket of the current attempt is listened to: one given up on (timed out, refused) is ignored.
import {
  CLOSE_DENIED,
  ERR_BAD_ROOM,
  ERR_DENIED,
  ERR_OLD_CLIENT,
  KEY_RE,
  LIMIT_MESSAGES,
  PROTOCOL,
} from 'walkie-relay-core/protocol'
import { createTimers } from '../shared/timers'
import type { RelayMsg } from '../shared/types'
import type { RoomKeys } from './crypto'

export interface RelayOpts {
  url: string
  /** Keys derived from the room secret; `keys.roomId` is the room as the relay knows it. */
  keys: RoomKeys
  /** Access key of the relay ('' = none). Sent as the subprotocol `k.<key>`, next to `walkie-v2`. */
  key: string
  uid: number
  name: string
  onMsg(m: RelayMsg): void
  /** Server restarted (new epoch): the caller should drop its feed. Fires before onMsg. */
  onReset(): void
  /** People in the room when we joined (us included). */
  onMembers?(n: number): void
  /** The relay refused something while the link is fine ("slow down", a daily limit): worth telling the user. */
  onNotice?(message: string): void
  /**
   * A daily limit is reached ('room limit reached for today', 'daily limit for your address'): nothing more goes
   * through until the next UTC day. '' = no limit (said at every join). Not sent again by the client, so not retried.
   */
  onLimit?(message: string): void
  /** Messages the room can still take today (`cap` = its daily limit, 0 = not told: said at every join, then with every live message). */
  onQuota?(left: number, cap: number): void
  /** Messages that could not be delivered for a minute (offline, then back): they are dropped, not resent. */
  onUndelivered?(count: number): void
  /**
   * connected = false: `error` is the server's last refusal ('room is full', kept while retrying) or '' when the
   * link just dropped. fatal = no more retries ('bad room code', 'access denied', 'invalid server address').
   */
  onState(connected: boolean, error: string, fatal: boolean): void
}

export interface RelayClient {
  /** false = not connected right now, the text was not sent. */
  say(text: string): boolean
  /** The app is back in the foreground: reconnect now if offline, else check the link with a fresh ping. */
  wake(): void
  /** Leaves the room. No callback of the options is called after it. */
  close(): void
}

/** The callbacks of RelayOpts: what the client reports. */
export type RelayEvents = Omit<RelayOpts, 'url' | 'keys' | 'key' | 'uid' | 'name'>

/** Where the link is (see the table at the top). */
type LinkPhase = 'connecting' | 'joining' | 'joined' | 'backoff' | 'failed' | 'closed'

/** A frame from the relay, as parsed: nothing in it is trusted. */
type Frame = any

export { KEY_RE }

export const MAX_TEXT = 500 // characters (code points) of one message
export const MAX_NAME = 32
// What one message may cost once JSON-escaped and UTF-8 encoded (a control character is 6 bytes, an emoji 4). With the
// sender's name and the fixed fields, the relay's limit on the encrypted payload (maxCipher, 3200 base64 characters)
// holds for any text: wire-limits.test.ts.
export const MAX_TEXT_BYTES = 2000

// Server errors that a retry cannot fix. Others ('room is full', 'server busy') are retried with backoff.
const FATAL = new Set([ERR_BAD_ROOM, ERR_DENIED, ERR_OLD_CLIENT])

// Default: /relay on the page's own host (the Vite dev proxy, or the relay itself when it serves the app in LAN mode).
const DEFAULT_URL = import.meta.env.VITE_RELAY_URL || `ws://${location.host}/relay`

// A socket stuck in CONNECTING (network just came back, stale route) never fires onclose for minutes.
const CONNECT_TIMEOUT_MS = 8000
// Reconnecting: 1 s, 2 s, 4 s ... capped at 30 s, with jitter.
const BACKOFF_FIRST_MS = 1000
const BACKOFF_MAX_MS = 30000
// The ping: a tick every 10 s; a ping unanswered for 15 s drops the socket; a tick later than 20 s is not judged.
const TICK_MS = 10000
const PING_TIMEOUT_MS = 15000
const LATE_TICK_MS = 20000
// A say not echoed for a minute is dropped, not resent.
const RESEND_WINDOW_MS = 60000
// (sender, cid) pairs remembered against replays.
const SEEN_MAX = 1000

const encoder = new TextEncoder()

// --- addresses and texts ---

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
  if (!t) return DEFAULT_URL
  if (/^wss?:\/\//i.test(t)) return t
  const bare = t.replace(/^https?:\/\//i, '')
  const secure = /^https:/i.test(t) || !/^(\d{1,3}(\.\d{1,3}){3}|localhost|[^/]*\.local)(:\d+)?(\/|$)/i.test(bare) // plain ws only for LAN-looking hosts
  return `${secure ? 'wss' : 'ws'}://${bare}`
}

const wireBytes = (ch: string) => encoder.encode(JSON.stringify(ch)).length - 2 // minus the quotes

/** A long text goes as several messages of at most MAX_TEXT characters and MAX_TEXT_BYTES, cut at a space when there is one in the last fifth. */
export function splitText(text: string): string[] {
  const chars = Array.from(text)
  const out: string[] = []
  let at = 0
  while (at < chars.length) {
    let end = at
    for (let bytes = 0; end < chars.length && end - at < MAX_TEXT; end++) {
      bytes += wireBytes(chars[end])
      if (bytes > MAX_TEXT_BYTES) break
    }
    if (end < chars.length) {
      const floor = at + (end - at) * 0.8
      for (let i = end; i > floor; i--)
        if (/\s/.test(chars[i - 1])) {
          end = i
          break
        }
    }
    out.push(chars.slice(at, end).join('').trim())
    at = end
  }
  return out.filter(Boolean)
}

/** 53 random bits: a message id nobody can predict (the relay drops a repeated sender+id, so a stranger must not guess them). */
function randomCid() {
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2))
  return (hi & 0x1fffff) * 2 ** 32 + lo
}

/** The delay before reconnect attempt `retry` (0 = the first). */
function backoff(retry: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** retry) * (0.75 + Math.random() * 0.5)
}

/** The relay's own answers that are a known daily limit (anything else is not trusted as one). */
const isLimit = (message: unknown): message is string => LIMIT_MESSAGES.includes(message as string)

// --- says not yet echoed ---

/**
 * Says not yet echoed by the server: a half-open socket can swallow one before we notice. They are resent after a
 * reconnect (the server drops duplicates by uid+cid), with the time they were said.
 */
function createOutbox(o: RelayOpts) {
  const pending = new Map<number, { text: string; at: number }>() // at: when it was said

  function send(sock: WebSocket, cid: number, text: string, at: number) {
    const c = o.keys.encrypt({ u: o.uid, n: o.name.slice(0, MAX_NAME), t: text, c: cid, s: at })
    sock.send(JSON.stringify({ type: 'say', c, cid }))
  }

  return {
    say(sock: WebSocket, text: string) {
      for (const part of splitText(text)) {
        const cid = randomCid()
        const at = Date.now()
        pending.set(cid, { text: part, at })
        send(sock, cid, part, at)
      }
    },

    echoed(cid: number) {
      pending.delete(cid)
    },

    clear() {
      pending.clear()
    },

    /** Sends again what is younger than a minute; drops the rest and returns how many were dropped. */
    resend(sock: WebSocket): number {
      const now = Date.now()
      let dropped = 0
      for (const [cid, p] of pending) {
        if (now - p.at <= RESEND_WINDOW_MS) {
          send(sock, cid, p.text, p.at)
          continue
        }
        pending.delete(cid)
        dropped++
      }
      return dropped
    },
  }
}

// --- the link ---

export function startRelay(o: RelayOpts): RelayClient {
  const parsed = checkRelayUrl(o.url)
  // The room id also goes into the URL (`?room=`, `&room=` after an existing query): the Cloudflare relay routes by it.
  // The join frame carries it too.
  parsed?.searchParams.set('room', o.keys.roomId)
  const protocols = o.key ? [PROTOCOL, `k.${o.key}`] : [PROTOCOL]

  let phase: LinkPhase = 'connecting'
  let ws: WebSocket | null = null // the socket of the current attempt; null in backoff, failed, closed
  let retry = 0
  let lastError = '' // the server's last refusal, shown while retrying; cleared by a successful join
  // What has been received. In memory only: a fresh start gets the room's whole history.
  const inbox = { lastSeenId: 0, epoch: '', seen: new Set<string>() } // seen: (sender, cid) already shown
  const ping = { sentAt: 0, lastTick: Date.now() } // sentAt 0 = no ping outstanding
  const outbox = createOutbox(o)
  // The timers of the current phase: the connect timeout, the reconnect, the fatal report. enter() clears them.
  const phaseTimers = createTimers()
  // The 10 s tick of the ping, for as long as the client lives.
  const tickTimer = createTimers()

  /** The only place the phase changes. */
  function enter(next: LinkPhase) {
    phaseTimers.clear()
    phase = next
  }

  /** Every callback goes out through here: after close() nothing is reported. */
  function emit<K extends keyof RelayEvents>(name: K, ...args: Parameters<NonNullable<RelayEvents[K]>>) {
    if (phase === 'closed') return
    const fn = o[name] as ((...a: typeof args) => void) | undefined
    fn?.(...args)
  }

  // --- attempts ---

  function connect() {
    let sock: WebSocket
    try {
      sock = new WebSocket(parsed!.href, protocols)
    } catch {
      return fail('invalid server address') // e.g. a bad port: the URL parser let it through
    }
    ws = sock
    enter('connecting')
    console.log(`relay: connecting to ${parsed!.host}${retry ? ` (attempt ${retry + 1})` : ''}`) // never the room id (it is in the query)
    phaseTimers.after(CONNECT_TIMEOUT_MS, () => giveUpConnecting(sock))

    sock.onopen = () => sock === ws && opened(sock)
    sock.onmessage = e => sock === ws && received(sock, e.data)
    sock.onclose = e => sock === ws && closedBy(sock, e)
  }

  function giveUpConnecting(sock: WebSocket) {
    if (sock.readyState !== WebSocket.CONNECTING) return
    console.warn('relay: no answer in 8 s (blocked or unreachable)')
    drop(sock)
  }

  function opened(sock: WebSocket) {
    console.log('relay: socket open')
    enter('joining')
    ping.sentAt = 0
    const { lastSeenId, epoch } = inbox
    sock.send(JSON.stringify({ type: 'join', room: o.keys.roomId, uid: o.keys.tag(o.uid), lastSeenId, epoch }))
  }

  function closedBy(sock: WebSocket, e: CloseEvent) {
    const before = phase === 'joined' ? '' : ', before joining'
    console.warn(`relay: socket closed, code ${e.code}${e.reason ? ` (${e.reason})` : ''}${before}`)
    if (e.code === CLOSE_DENIED) return fail(ERR_DENIED)
    lost(sock)
  }

  /** The current socket is gone: report it and try again after the backoff. */
  function lost(sock: WebSocket) {
    if (sock !== ws) return
    ws = null
    enter('backoff')
    phaseTimers.after(backoff(retry++), connect)
    emit('onState', false, lastError, false) // a close() from inside it also cancels the reconnect
  }

  /** Drops a socket we gave up on, without waiting for a close handshake on a dead link. */
  function drop(sock: WebSocket) {
    lost(sock)
    sock.close()
  }

  /** Network is back, the app is foregrounded: do not wait out the backoff. */
  function retryNow() {
    if (phase !== 'backoff') return
    retry = 0
    connect()
  }

  const onVisible = () => document.visibilityState === 'visible' && retryNow()

  /** No more retries: stop everything, report the reason on the next tick (the caller may still be assigning the client). */
  function fail(message: string) {
    const sock = ws
    stop('failed')
    sock?.close()
    phaseTimers.after(0, () => emit('onState', false, message, true))
  }

  function stop(next: 'failed' | 'closed') {
    ws = null
    enter(next)
    tickTimer.clear()
    window.removeEventListener('online', retryNow)
    document.removeEventListener('visibilitychange', onVisible)
  }

  // --- the ping ---

  // The browser cannot see a half-open socket (Wi-Fi -> LTE, phone sleep): ping, and drop the socket if a ping stays
  // unanswered for 15 s. Ticks arriving late (throttled timers, wake from sleep) are not judged: the pong may simply
  // not have been processed yet. A new ping is sent only when none is outstanding, otherwise its clock would restart
  // every tick and never run out.
  function tick() {
    const now = Date.now()
    const late = now - ping.lastTick > LATE_TICK_MS
    ping.lastTick = now
    tickTimer.after(TICK_MS, tick)

    if (ws?.readyState !== WebSocket.OPEN) return
    if (!ping.sentAt) return sendPing(ws)
    if (now - ping.sentAt > PING_TIMEOUT_MS && !late) drop(ws)
  }

  function sendPing(sock: WebSocket) {
    ping.sentAt = Date.now()
    sock.send('{"type":"ping"}')
  }

  // --- frames from the relay ---

  function received(sock: WebSocket, data: unknown) {
    ping.sentAt = 0 // any frame is an answer
    let m: Frame
    try {
      m = JSON.parse(data as string)
    } catch {
      return // not ours
    }
    if (m.type === 'joined') onJoined(sock, m)
    else if (m.type === 'msg') onMsg(m)
    else if (m.type === 'limit') onLimit(m)
    else if (m.type === 'error') onError(sock, m)
  }

  function onJoined(sock: WebSocket, m: Frame) {
    enter('joined')
    retry = 0
    lastError = ''
    const members = Number(m.members) || 0
    console.log(`relay: joined, ${members} in the room`)

    const reset = m.epoch !== inbox.epoch
    inbox.epoch = m.epoch
    if (reset) {
      inbox.lastSeenId = 0
      inbox.seen.clear()
      emit('onReset')
    }
    emit('onMembers', members)
    emit('onLimit', isLimit(m.limit) ? m.limit : '')
    if (Number.isSafeInteger(m.left) && m.left >= 0) emit('onQuota', m.left, Number.isSafeInteger(m.cap) ? m.cap : 0)
    emit('onState', true, '', false)

    if (phase !== 'joined') return // closed from inside a callback
    const dropped = outbox.resend(sock)
    if (dropped) emit('onUndelivered', dropped)
  }

  function onMsg(m: Frame) {
    if (!Number.isSafeInteger(m.id) || m.id <= inbox.lastSeenId) return // an id like 1e300 would silence the room for good
    inbox.lastSeenId = m.id
    if (Number.isSafeInteger(m.left) && m.left >= 0) emit('onQuota', m.left, 0) // live messages only; the backlog has none

    const p = typeof m.c === 'string' ? o.keys.decrypt(m.c) : null
    if (!p) return console.warn('relay: a message that does not decrypt was dropped') // wrong key, damaged or forged
    if (p.u === o.uid) outbox.echoed(p.c)

    if (!firstSight(`${p.u}:${p.c}`)) return // from the ciphertext: the relay's own uid field proves nothing
    emit('onMsg', { id: m.id, uid: p.u, name: p.n, text: p.t, ts: Math.floor(p.s / 1000), cid: p.c })
  }

  /** false = this (sender, cid) was already shown: a relay could replay a message under a new id. */
  function firstSight(id: string): boolean {
    const { seen } = inbox
    if (seen.has(id)) return false
    seen.add(id)
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value as string)
    return true
  }

  function onLimit(m: Frame) {
    if (phase === 'joined' && isLimit(m.message)) emit('onLimit', m.message)
  }

  /** Before the join, an error is a refusal (retried with backoff unless fatal); after it, the link itself is fine. */
  function onError(sock: WebSocket, m: Frame) {
    if (phase === 'joined') return onNotice(m)

    const message = String(m.message ?? 'server error')
    if (FATAL.has(message)) return fail(message)
    lastError = message // kept on screen while retrying with backoff (e.g. room is full)
    drop(sock)
  }

  function onNotice(m: Frame) {
    console.warn('relay:', m.message) // e.g. "slow down": the link itself is fine
    if (!isLimit(m.message)) return emit('onNotice', String(m.message ?? ''))
    outbox.clear() // refused for the rest of the day: a resend after a reconnect would only be refused again
    emit('onLimit', m.message)
  }

  // --- start ---

  if (parsed) {
    window.addEventListener('online', retryNow)
    document.addEventListener('visibilitychange', onVisible)
    tickTimer.after(TICK_MS, tick)
    connect()
  } else fail('invalid server address')

  // --- the public object ---

  return {
    say(text) {
      if (phase !== 'joined' || ws?.readyState !== WebSocket.OPEN) return false
      outbox.say(ws, text)
      return true
    },

    wake() {
      if (ws?.readyState === WebSocket.OPEN) sendPing(ws) // the tick drops the socket if this stays unanswered
      else retryNow()
    },

    close() {
      if (phase === 'closed') return
      const sock = ws
      if (phase === 'joined' && sock?.readyState === WebSocket.OPEN) sock.send('{"type":"leave"}') // last one out deletes the room
      stop('closed')
      sock?.close()
    },
  }
}
