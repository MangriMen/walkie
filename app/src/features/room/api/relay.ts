// Walkie relay client: join a room, receive messages, reconnect with backoff, catch up on missed messages via
// lastSeenId. Protocol: relay-core/src/protocol.ts. Messages are end-to-end encrypted (crypto.ts): the relay only
// carries ciphertext, the decrypted text goes to onMsg. The client is put together from:
//
//   link.ts    the socket and its phases (connecting/joining/joined/backoff/failed/closed), reconnects; ping.ts
//   frames.ts  the join frame out, the relay's frames in (joined, msg, limit, error)
//   outbox.ts  what goes out: long texts cut to fit, says not yet echoed
//   inbox.ts   what came in: the position in the room's history, replays dropped
//
// After close() no callback of the options is called: every report goes through one gate.
import { KEY_RE, PROTOCOL } from 'walkie-relay-core/protocol'

import type { RelayMsg } from '@/features/messages'

import type { RoomKeys } from '../model/crypto'
import { relayFrames } from '../model/frames'
import { createInbox } from '../model/inbox'
import { createLink } from '../model/link'
import { createOutbox } from '../model/outbox'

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

export { KEY_RE }
export { MAX_NAME, MAX_TEXT, MAX_TEXT_BYTES, splitText } from '../model/outbox'

// Default: /relay on the page's own host (the Vite dev proxy, or the relay itself when it serves the app in LAN mode).
const DEFAULT_URL = import.meta.env.VITE_RELAY_URL || `ws://${location.host}/relay`

// --- addresses ---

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

  if (!t) {
    return DEFAULT_URL
  }

  if (/^wss?:\/\//i.test(t)) {
    return t
  }

  const bare = t.replace(/^https?:\/\//i, '')
  const secure =
    /^https:/i.test(t) ||
    !/^(\d{1,3}(\.\d{1,3}){3}|localhost|[^/]*\.local)(:\d+)?(\/|$)/i.test(bare) // plain ws only for LAN-looking hosts

  return `${secure ? 'wss' : 'ws'}://${bare}`
}

// --- the client ---

export function startRelay(o: RelayOpts): RelayClient {
  const url = checkRelayUrl(o.url)
  // The room id also goes into the URL (`?room=`, `&room=` after an existing query): the Cloudflare relay routes by it.
  // The join frame carries it too.
  url?.searchParams.set('room', o.keys.roomId)
  const link = createLink(url, o.key ? [PROTOCOL, `k.${o.key}`] : [PROTOCOL])
  const outbox = createOutbox(o)
  const inbox = createInbox(o.keys, o.uid, {
    echoed: cid => outbox.echoed(cid),
    quota: left => report('onQuota', left, 0), // live messages only; the backlog has none
    msg: m => report('onMsg', m),
  })

  /** Every callback goes out through here: after close() nothing is reported. */
  function report<K extends keyof RelayEvents>(
    name: K,
    ...args: Parameters<NonNullable<RelayEvents[K]>>
  ) {
    if (link.phase === 'closed') {
      return
    }

    const fn = o[name] as ((...a: typeof args) => void) | undefined
    fn?.(...args)
  }

  link.start(relayFrames({ keys: o.keys, uid: o.uid, link, inbox, outbox, report }))

  return {
    say(text) {
      const sock = link.socket

      if (link.phase !== 'joined' || sock?.readyState !== WebSocket.OPEN) {
        return false
      }

      outbox.say(sock, text)

      return true
    },

    wake: () => link.wake(),

    close() {
      const sock = link.socket

      if (link.phase === 'joined' && sock?.readyState === WebSocket.OPEN) {
        sock.send('{"type":"leave"}') // last one out deletes the room
      }

      link.close()
    },
  }
}
