// Walkie relay client: join a room, receive messages, reconnect with backoff,
// catch up on missed messages via lastSeenId. Protocol: server/relay.py.

export interface RelayMsg {
  id: number
  uid: number
  name: string
  text: string
  ts: number
  cid?: number
}

export interface RelayOpts {
  url: string
  room: string
  uid: number
  name: string
  onMsg(m: RelayMsg): void
  /** Server restarted (new epoch): the caller should drop its feed. Fires before onMsg. */
  onReset(): void
  onState(connected: boolean, error?: string): void
}

// Default: /relay on the page's own host (the Vite dev proxy, or the relay itself when it serves the app in LAN mode).
const DEFAULT_URL = import.meta.env.VITE_RELAY_URL || `ws://${location.host}/relay`

/** What the user typed as the server: "192.168.1.5:8766", "relay.example.com" or a full ws(s):// URL ('' = default). */
export function relayUrl(typed: string): string {
  const t = typed.trim()
  if (!t) return DEFAULT_URL
  if (/^wss?:\/\//i.test(t)) return t
  const bare = t.replace(/^https?:\/\//i, '')
  const secure = /^https:/i.test(t) || !(/^(\d{1,3}(\.\d{1,3}){3}|localhost|[^/]*\.local)(:\d+)?(\/|$)/i.test(bare)) // plain ws only for LAN-looking hosts
  return `${secure ? 'wss' : 'ws'}://${bare}`
}

export interface RelayClient {
  /** false = not connected right now, the text was not sent. */
  say(text: string): boolean
  close(): void
}

const sendSay = (s: WebSocket, cid: number, text: string) => s.send(JSON.stringify({ type: 'say', text, cid }))

export function startRelay(o: RelayOpts): RelayClient {
  let ws: WebSocket | null = null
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
  let nextCid = Date.now() % 1_000_000_000 // unique across page reloads for the same uid
  const pending = new Map<number, { text: string; at: number }>()

  // The browser cannot see a half-open socket (Wi-Fi -> LTE, phone sleep): ping, and drop the
  // socket if a ping stays unanswered for 15 s. Ticks arriving late (throttled timers, wake from
  // sleep) are not judged: the pong may simply not have been processed yet.
  const pinger = window.setInterval(() => {
    const now = Date.now()
    const late = now - lastTick > 20000
    lastTick = now
    if (ws?.readyState !== WebSocket.OPEN) return
    if (pingSentAt && now - pingSentAt > 15000 && !late) {
      const dead = ws
      lost(dead) // do not wait for a close handshake on a dead link
      dead.close()
    } else {
      pingSentAt = now
      ws.send('{"type":"ping"}')
    }
  }, 10000)

  function connect() {
    const sock = new WebSocket(o.url)
    ws = sock
    // A socket stuck in CONNECTING (network just came back, stale route) never fires onclose for minutes.
    const connectTimer = window.setTimeout(() => {
      if (sock.readyState === WebSocket.CONNECTING) {
        lost(sock)
        sock.close()
      }
    }, 8000)
    sock.onopen = () => {
      clearTimeout(connectTimer)
      joined = false
      pingSentAt = 0
      sock.send(JSON.stringify({ type: 'join', room: o.room, uid: o.uid, name: o.name, lastSeenId, epoch }))
    }
    sock.onmessage = e => {
      pingSentAt = 0
      const m = JSON.parse(e.data as string)
      if (m.type === 'joined') {
        joined = true
        retry = 0
        const reset = m.epoch !== epoch
        if (reset) lastSeenId = 0
        epoch = m.epoch
        if (reset) o.onReset()
        o.onState(true)
        const now = Date.now()
        for (const [cid, p] of pending) {
          if (now - p.at > 60000) pending.delete(cid)
          else sendSay(sock, cid, p.text)
        }
      } else if (m.type === 'msg') {
        if (m.id <= lastSeenId) return
        lastSeenId = m.id
        if (m.uid === o.uid && typeof m.cid === 'number') pending.delete(m.cid)
        o.onMsg(m)
      } else if (m.type === 'error') {
        if (joined) return console.warn('relay:', m.message) // e.g. "slow down": the link itself is fine
        o.onState(false, m.message)
        lost(sock) // retry with backoff (e.g. room was full)
        sock.close()
      }
    }
    sock.onclose = () => {
      clearTimeout(connectTimer)
      lost(sock)
    }
  }

  function lost(sock: WebSocket) {
    if (ws !== sock || closed) return
    ws = null
    joined = false
    o.onState(false)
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
      const cid = nextCid++
      pending.set(cid, { text, at: Date.now() })
      sendSay(ws, cid, text)
      return true
    },
    close() {
      if (joined && ws?.readyState === WebSocket.OPEN) ws.send('{"type":"leave"}') // last one out deletes the room
      closed = true
      clearTimeout(timer)
      clearInterval(pinger)
      window.removeEventListener('online', retryNow)
      document.removeEventListener('visibilitychange', onVisible)
      ws?.close()
    },
  }
}
