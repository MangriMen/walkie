// The link to the relay: one socket at a time, reconnected with backoff. What goes over it (the join, the frames):
// frames.ts. A small state machine; enter() is the only place the phase changes, and leaving a phase cancels its
// timers:
//
//   phase       event                                   next
//   connecting  socket open                             joining     events.open: the join frame goes out
//   connecting  no answer in 8 s                        backoff     events.down (so on every way to backoff)
//   joining     joined() (the relay said "joined")      joined      the backoff starts over
//   joining     drop() (a refusal: "room is full")      backoff
//   any socket  socket closed, a ping unanswered 15 s   backoff     (ping.ts)
//   backoff     1 s, 2 s, 4 s ... 30 s; "online", the
//               app visible again, wake()               connecting
//   any         fail() (a fatal refusal), close code
//               4401, a bad address                     failed      no retries; events.failed on the next tick
//   any         close()                                 closed      no event after it, ever
//
// Only the socket of the current attempt is listened to: one given up on (timed out, refused) is ignored.
import { CLOSE_DENIED, ERR_DENIED } from 'walkie-relay-core/protocol'

import { createTimers } from '@/shared/utils'

import { startPing } from './ping'

/** Where the link is (see the table at the top). */
export type LinkPhase = 'connecting' | 'joining' | 'joined' | 'backoff' | 'failed' | 'closed'

/** What the link tells the protocol (frames.ts). */
export interface LinkEvents {
  /** The socket is open (joining): the join frame goes out on it. */
  open(sock: WebSocket): void
  /** A frame came on the socket of the current attempt. */
  frame(sock: WebSocket, data: unknown): void
  /** The socket is gone (backoff). The reconnect is already planned: a close() from inside cancels it. */
  down(): void
  /** No more retries (failed), told on the next tick: the caller may still be assigning the client. */
  failed(message: string): void
}

export interface Link {
  readonly phase: LinkPhase
  /** The socket of the current attempt; null in backoff, failed, closed. */
  readonly socket: WebSocket | null
  /** The first attempt (or the failure of a bad address, url = null). Nothing happens before it. */
  start(events: LinkEvents): void
  /** The relay said "joined": the backoff starts over. */
  joined(): void
  /** Gives up on this socket (a refusal): reported down, tried again after the backoff. */
  drop(sock: WebSocket): void
  /** No more retries: the socket is closed, the reason is told on the next tick. */
  fail(message: string): void
  /** The app is back in the foreground: reconnect now if offline, else check the link with a fresh ping. */
  wake(): void
  /** Stops for good: no event after it. */
  close(): void
}

// A socket stuck in CONNECTING (network just came back, stale route) never fires onclose for minutes.
const CONNECT_TIMEOUT_MS = 8000
// Reconnecting: 1 s, 2 s, 4 s ... capped at 30 s, with jitter.
const BACKOFF_FIRST_MS = 1000
const BACKOFF_MAX_MS = 30000

/** The delay before reconnect attempt `retry` (0 = the first). */
function backoff(retry: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** retry) * (0.75 + Math.random() * 0.5)
}

// oxlint-disable-next-line eslint/max-lines-per-function -- the link state machine (the table at the top) on one screen: its phases, timers and every transition in one closure; the ping (ping.ts) and the frames (frames.ts) are apart
export function createLink(url: URL | null, protocols: string[]): Link {
  let phase: LinkPhase = 'connecting'
  let ws: WebSocket | null = null // the socket of the current attempt; null in backoff, failed, closed
  let retry = 0
  let events: LinkEvents | null = null
  // The timers of the current phase: the connect timeout, the reconnect, the fatal report. enter() clears them.
  const phaseTimers = createTimers()
  const ping = startPing(() => ws, drop)
  const onVisible = () => document.visibilityState === 'visible' && retryNow()

  /** The only place the phase changes. */
  function enter(next: LinkPhase) {
    phaseTimers.clear()
    phase = next
  }

  function connect() {
    let sock: WebSocket

    try {
      sock = new WebSocket(url!.href, protocols)
    } catch {
      return fail('invalid server address') // e.g. a bad port: the URL parser let it through
    }

    ws = sock
    enter('connecting')
    console.log(`relay: connecting to ${url!.host}${retry ? ` (attempt ${retry + 1})` : ''}`) // never the room id (it is in the query)
    phaseTimers.after(CONNECT_TIMEOUT_MS, () => giveUpConnecting(sock))

    sock.onopen = () => sock === ws && opened(sock)
    sock.onmessage = e => sock === ws && received(sock, e.data)
    sock.onclose = e => sock === ws && closedBy(sock, e)
  }

  function giveUpConnecting(sock: WebSocket) {
    if (sock.readyState !== WebSocket.CONNECTING) {
      return
    }

    console.warn(`relay: no answer in ${CONNECT_TIMEOUT_MS / 1000} s (blocked or unreachable)`)
    drop(sock)
  }

  function opened(sock: WebSocket) {
    console.log('relay: socket open')
    enter('joining')
    ping.answered()
    events?.open(sock)
  }

  function received(sock: WebSocket, data: unknown) {
    ping.answered() // any frame is an answer
    events?.frame(sock, data)
  }

  function closedBy(sock: WebSocket, e: CloseEvent) {
    const before = phase === 'joined' ? '' : ', before joining'
    console.warn(`relay: socket closed, code ${e.code}${e.reason ? ` (${e.reason})` : ''}${before}`)

    if (e.code === CLOSE_DENIED) {
      return fail(ERR_DENIED)
    }

    lost(sock)
  }

  /** The current socket is gone: report it and try again after the backoff. */
  function lost(sock: WebSocket) {
    if (sock !== ws) {
      return
    }

    ws = null
    enter('backoff')
    phaseTimers.after(backoff(retry++), connect)
    events?.down() // a close() from inside it also cancels the reconnect
  }

  /** Drops a socket we gave up on, without waiting for a close handshake on a dead link. */
  function drop(sock: WebSocket) {
    lost(sock)
    sock.close()
  }

  /** Network is back, the app is foregrounded: do not wait out the backoff. */
  function retryNow() {
    if (phase !== 'backoff') {
      return
    }

    retry = 0
    connect()
  }

  function fail(message: string) {
    const sock = ws
    stop('failed')
    sock?.close()
    phaseTimers.after(0, () => events?.failed(message))
  }

  function stop(next: 'failed' | 'closed') {
    ws = null
    enter(next)
    ping.stop()
    window.removeEventListener('online', retryNow)
    document.removeEventListener('visibilitychange', onVisible)
  }

  return {
    get phase() {
      return phase
    },

    get socket() {
      return ws
    },

    start(ev) {
      events = ev

      if (!url) {
        return fail('invalid server address')
      }

      window.addEventListener('online', retryNow)
      document.addEventListener('visibilitychange', onVisible)
      connect()
    },

    joined() {
      enter('joined')
      retry = 0
    },

    drop,
    fail,

    wake() {
      if (ws?.readyState === WebSocket.OPEN) {
        ping.send(ws) // the tick drops the socket if this stays unanswered
      } else {
        retryNow()
      }
    },

    close() {
      if (phase === 'closed') {
        return
      }

      const sock = ws
      stop('closed')
      sock?.close()
    },
  }
}
