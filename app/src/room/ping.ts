// The ping of the link. The browser cannot see a half-open socket (Wi-Fi -> LTE, phone sleep): a tick every 10 s
// pings, and a socket that leaves a ping unanswered for 15 s is given up on. Ticks arriving late (throttled timers,
// wake from sleep) are not judged: the pong may simply not have been processed yet. A new ping is sent only when none
// is outstanding, otherwise its clock would restart every tick and never run out.
import { PING } from 'walkie-relay-core/protocol'
import { createTimers } from '../shared/timers'

// A tick every 10 s; a ping unanswered for 15 s drops the socket; a tick later than 20 s is not judged.
const TICK_MS = 10000
const PING_TIMEOUT_MS = 15000
const LATE_TICK_MS = 20000

export interface Ping {
  /** Any frame came (or a new socket opened): no ping is outstanding. */
  answered(): void
  /** Pings now; the tick gives up on the socket if this stays unanswered. */
  send(sock: WebSocket): void
  /** No more ticks. */
  stop(): void
}

/** Ticks until stop(). `socket()`: the socket to check now (null = none); `dead(sock)`: give up on it. */
export function startPing(socket: () => WebSocket | null, dead: (sock: WebSocket) => void): Ping {
  let sentAt = 0 // 0 = no ping outstanding
  let lastTick = Date.now()
  const timer = createTimers()

  function tick() {
    const now = Date.now()
    const late = now - lastTick > LATE_TICK_MS
    lastTick = now
    timer.after(TICK_MS, tick)
    const sock = socket()

    if (sock?.readyState !== WebSocket.OPEN) {
      return
    }

    if (!sentAt) {
      return send(sock)
    }

    if (now - sentAt > PING_TIMEOUT_MS && !late) {
      dead(sock)
    }
  }

  function send(sock: WebSocket) {
    sentAt = Date.now()
    sock.send(PING)
  }

  timer.after(TICK_MS, tick)

  return {
    answered() {
      sentAt = 0
    },
    send,
    stop: () => timer.clear(),
  }
}
