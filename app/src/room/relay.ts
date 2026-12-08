// Walkie relay client: join a room, receive messages, reconnect with backoff,
// catch up on missed messages via lastSeenId. Protocol: relay-core/src/protocol.ts. Messages are end-to-end
// encrypted (crypto.ts): the relay only carries ciphertext, the decrypted text goes to onMsg.
import {
  CLOSE_DENIED,
  ERR_BAD_ROOM,
  ERR_DENIED,
  ERR_OLD_CLIENT,
  KEY_RE,
  LIMIT_MESSAGES,
  PROTOCOL,
} from 'walkie-relay-core/protocol'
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

/** The parsed address if it is a usable ws:// or wss:// URL, else null. */
export function checkRelayUrl(url: string): URL | null {
  try {
    const u = new URL(url)
    return u.protocol === 'ws:' || u.protocol === 'wss:' ? u : null
  } catch {
    return null
  }
}

export { KEY_RE }

// Server errors that a retry cannot fix. Others ('room is full', 'server busy') are retried with backoff.
const FATAL = new Set([ERR_BAD_ROOM, ERR_DENIED, ERR_OLD_CLIENT])

// Default: /relay on the page's own host (the Vite dev proxy, or the relay itself when it serves the app in LAN mode).
const DEFAULT_URL = import.meta.env.VITE_RELAY_URL || `ws://${location.host}/relay`

/** What the user typed as the server: "192.168.1.5:8766", "relay.example.com" or a full ws(s):// URL ('' = default). */
export function relayUrl(typed: string): string {
  const t = typed.trim()
  if (!t) return DEFAULT_URL
  if (/^wss?:\/\//i.test(t)) return t
  const bare = t.replace(/^https?:\/\//i, '')
  const secure = /^https:/i.test(t) || !/^(\d{1,3}(\.\d{1,3}){3}|localhost|[^/]*\.local)(:\d+)?(\/|$)/i.test(bare) // plain ws only for LAN-looking hosts
  return `${secure ? 'wss' : 'ws'}://${bare}`
}

export interface RelayClient {
  /** false = not connected right now, the text was not sent. */
  say(text: string): boolean
  /** The app is back in the foreground: reconnect now if offline, else check the link with a fresh ping. */
  wake(): void
  close(): void
}

/** 53 random bits: a message id nobody can predict (the relay drops a repeated sender+id, so a stranger must not guess them). */
const randomCid = () => {
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2))
  return (hi & 0x1fffff) * 2 ** 32 + lo
}
export const MAX_TEXT = 500 // characters (code points) of one message
export const MAX_NAME = 32
// What one message may cost once JSON-escaped and UTF-8 encoded (a control character is 6 bytes, an emoji 4). With the
// sender's name and the fixed fields, the relay's limit on the encrypted payload (maxCipher, 3200 base64 characters)
// holds for any text: wire-limits.test.ts.
export const MAX_TEXT_BYTES = 2000
const encoder = new TextEncoder()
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

// Reported on the next tick: the caller may still be assigning the client that startRelay returns.
const later = (fn: () => void) => void window.setTimeout(fn)

export function startRelay(o: RelayOpts): RelayClient {
  const parsed = checkRelayUrl(o.url)
  if (!parsed) {
    later(() => o.onState(false, 'invalid server address', true))
    return { say: () => false, wake() {}, close() {} }
  }
  // The room id also goes into the URL (`?room=`, `&room=` after an existing query): the Cloudflare relay routes by it.
  // The join message below carries it too.
  parsed.searchParams.set('room', o.keys.roomId)
  const url = parsed.href
  const protocols = o.key ? [PROTOCOL, `k.${o.key}`] : [PROTOCOL]
  let ws: WebSocket | null = null
  let lastError = '' // the server's last refusal, shown while retrying; cleared by a successful join
  let lastSeenId = 0 // in memory only: a fresh join gets the room's whole history
  let epoch = ''
  let retry = 0
  let timer: number | undefined
  let closed = false
  let joined = false
  let pingSentAt = 0 // 0 = no ping outstanding
  let lastTick = Date.now()
  // Says not yet echoed by the server: a half-open socket can swallow one before we notice.
  // They are resent after a reconnect (the server drops duplicates by uid+cid).
  const pending = new Map<number, { text: string; at: number; s: number }>() // s: when it was said, kept for a resend
  const seen = new Set<string>() // (sender, cid) already shown: a relay could replay a message under a new id
  const sendSay = (sock: WebSocket, cid: number, text: string, sentAt: number) =>
    sock.send(
      JSON.stringify({
        type: 'say',
        c: o.keys.encrypt({ u: o.uid, n: o.name.slice(0, MAX_NAME), t: text, c: cid, s: sentAt }),
        cid,
      }),
    )

  // The browser cannot see a half-open socket (Wi-Fi -> LTE, phone sleep): ping, and drop the
  // socket if a ping stays unanswered for 15 s. Ticks arriving late (throttled timers, wake from
  // sleep) are not judged: the pong may simply not have been processed yet. A new ping is sent only
  // when none is outstanding, otherwise its clock would restart every tick and never run out.
  const pinger = window.setInterval(() => {
    const now = Date.now()
    const late = now - lastTick > 20000
    lastTick = now
    if (ws?.readyState !== WebSocket.OPEN) return
    if (pingSentAt && now - pingSentAt > 15000 && !late) {
      const dead = ws
      lost(dead) // do not wait for a close handshake on a dead link
      dead.close()
    } else if (!pingSentAt) {
      ping(ws)
    }
  }, 10000)
  function ping(sock: WebSocket) {
    pingSentAt = Date.now()
    sock.send('{"type":"ping"}')
  }

  // No more retries: stop the timers and listeners, report the reason.
  function fail(sock: WebSocket | null, message: string) {
    stop()
    sock?.close()
    later(() => o.onState(false, message, true))
  }
  function stop() {
    closed = true
    ws = null
    clearTimeout(timer)
    clearInterval(pinger)
    window.removeEventListener('online', retryNow)
    document.removeEventListener('visibilitychange', onVisible)
  }

  function connect() {
    let sock: WebSocket
    try {
      sock = new WebSocket(url, protocols)
    } catch {
      return fail(null, 'invalid server address') // e.g. a bad port: the URL parser let it through
    }
    ws = sock
    console.log(`relay: connecting to ${parsed!.host}${retry ? ` (attempt ${retry + 1})` : ''}`) // never the room id (it is in the query)
    // A socket stuck in CONNECTING (network just came back, stale route) never fires onclose for minutes.
    const connectTimer = window.setTimeout(() => {
      if (sock.readyState === WebSocket.CONNECTING) {
        console.warn('relay: no answer in 8 s (blocked or unreachable)')
        lost(sock)
        sock.close()
      }
    }, 8000)
    sock.onopen = () => {
      console.log('relay: socket open')
      clearTimeout(connectTimer)
      joined = false
      pingSentAt = 0
      sock.send(JSON.stringify({ type: 'join', room: o.keys.roomId, uid: o.keys.tag(o.uid), lastSeenId, epoch }))
    }
    sock.onmessage = e => {
      pingSentAt = 0
      let m: any
      try {
        m = JSON.parse(e.data as string)
      } catch {
        return // not ours
      }
      if (m.type === 'joined') {
        joined = true
        retry = 0
        lastError = ''
        const reset = m.epoch !== epoch
        if (reset) lastSeenId = 0
        epoch = m.epoch
        if (reset) {
          seen.clear()
          o.onReset()
        }
        o.onMembers?.(Number(m.members) || 0)
        o.onLimit?.(typeof m.limit === 'string' && LIMIT_MESSAGES.includes(m.limit) ? m.limit : '')
        if (Number.isSafeInteger(m.left) && m.left >= 0) o.onQuota?.(m.left, Number.isSafeInteger(m.cap) ? m.cap : 0)
        console.log(`relay: joined, ${Number(m.members) || 0} in the room`)
        o.onState(true, '', false)
        const now = Date.now()
        let dropped = 0
        for (const [cid, p] of pending) {
          if (now - p.at > 60000) {
            pending.delete(cid)
            dropped++
          } else sendSay(sock, cid, p.text, p.s)
        }
        if (dropped) o.onUndelivered?.(dropped)
      } else if (m.type === 'msg') {
        if (!Number.isSafeInteger(m.id) || m.id <= lastSeenId) return // an id like 1e300 would silence the room for good
        lastSeenId = m.id
        if (Number.isSafeInteger(m.left) && m.left >= 0) o.onQuota?.(m.left, 0) // live messages only; the backlog has none
        const p = typeof m.c === 'string' ? o.keys.decrypt(m.c) : null
        if (!p) return console.warn('relay: a message that does not decrypt was dropped') // wrong key, damaged or forged
        if (p.u === o.uid) pending.delete(p.c)
        const id = `${p.u}:${p.c}` // from the ciphertext: the relay's own uid field proves nothing
        if (seen.has(id)) return
        seen.add(id)
        if (seen.size > 1000) seen.delete(seen.values().next().value as string)
        o.onMsg({ id: m.id, uid: p.u, name: p.n, text: p.t, ts: Math.floor(p.s / 1000), cid: p.c })
      } else if (m.type === 'limit') {
        if (joined && LIMIT_MESSAGES.includes(m.message)) o.onLimit?.(m.message)
      } else if (m.type === 'error') {
        if (joined) {
          console.warn('relay:', m.message) // e.g. "slow down": the link itself is fine
          if (LIMIT_MESSAGES.includes(m.message)) {
            pending.clear() // refused for the rest of the day: a resend after a reconnect would only be refused again
            return o.onLimit?.(m.message)
          }
          o.onNotice?.(String(m.message ?? ''))
          return
        }
        const message = String(m.message ?? 'server error')
        if (FATAL.has(message)) return fail(sock, message)
        lastError = message // kept on screen while retrying with backoff (e.g. room is full)
        lost(sock)
        sock.close()
      }
    }
    sock.onclose = e => {
      console.warn(`relay: socket closed, code ${e.code}${e.reason ? ` (${e.reason})` : ''}${joined ? '' : ', before joining'}`)
      clearTimeout(connectTimer)
      if (e.code === CLOSE_DENIED && ws === sock && !closed) return fail(null, ERR_DENIED)
      lost(sock)
    }
  }

  function lost(sock: WebSocket) {
    if (ws !== sock || closed) return
    ws = null
    joined = false
    o.onState(false, lastError, false)
    // 1s, 2s, 4s ... capped at 30s, with jitter
    const delay = Math.min(30000, 1000 * 2 ** retry++) * (0.75 + Math.random() * 0.5)
    timer = window.setTimeout(connect, delay)
  }
  // Network is back / app is foregrounded: do not wait out the backoff.
  function retryNow() {
    if (ws || closed) return
    clearTimeout(timer)
    retry = 0
    connect()
  }
  const onVisible = () => document.visibilityState === 'visible' && retryNow()
  window.addEventListener('online', retryNow)
  document.addEventListener('visibilitychange', onVisible)
  connect()

  return {
    say(text: string): boolean {
      if (!joined || ws?.readyState !== WebSocket.OPEN) return false
      for (const part of splitText(text)) {
        const cid = randomCid()
        const at = Date.now()
        pending.set(cid, { text: part, at, s: at })
        sendSay(ws, cid, part, at)
      }
      return true
    },
    wake() {
      if (closed) return
      if (ws?.readyState === WebSocket.OPEN) ping(ws) // the pinger drops the socket if this stays unanswered
      else retryNow()
    },
    close() {
      if (joined && ws?.readyState === WebSocket.OPEN) ws.send('{"type":"leave"}') // last one out deletes the room
      const sock = ws
      stop()
      sock?.close()
    },
  }
}
