// What goes over the link (link.ts): the join frame out, the relay's frames in. Protocol: relay-core/src/protocol.ts.
// A frame moves the link (joined, a refusal retried with backoff, a fatal one) and is reported through the client's
// callbacks; nothing in a frame is trusted.
import {
  ERR_BAD_ROOM,
  ERR_DENIED,
  ERR_OLD_CLIENT,
  LIMIT_MESSAGES,
} from 'walkie-relay-core/protocol'

import type { RelayEvents } from '../api/relay'
import type { RoomKeys } from './crypto'
import type { createInbox } from './inbox'
import type { Link, LinkEvents } from './link'
import type { createOutbox } from './outbox'

/** Reports one callback of the client (none after close()). */
export type Report = <K extends keyof RelayEvents>(
  name: K,
  ...args: Parameters<NonNullable<RelayEvents[K]>>
) => void

/** What the frames work with: one client's link, its history, its unsent says and its callbacks. */
export interface FramesDeps {
  keys: RoomKeys
  uid: number
  link: Link
  inbox: ReturnType<typeof createInbox>
  outbox: ReturnType<typeof createOutbox>
  report: Report
}

interface Session extends FramesDeps {
  /** The server's last refusal, shown while retrying; cleared by a successful join. */
  lastError: string
}

/** A frame from the relay, as parsed: nothing in it is trusted. */
type Frame = any

// Server errors that a retry cannot fix. Others ('room is full', 'server busy') are retried with backoff.
const FATAL = new Set([ERR_BAD_ROOM, ERR_DENIED, ERR_OLD_CLIENT])

/** The relay's own answers that are a known daily limit (anything else is not trusted as one). */
export const isLimit = (message: unknown): message is string =>
  LIMIT_MESSAGES.includes(message as string)

/** The link's events for one client: the join goes out on every new socket, its frames come in. */
export function relayFrames(deps: FramesDeps): LinkEvents {
  const s: Session = { ...deps, lastError: '' }

  return {
    open(sock) {
      const { lastSeenId, epoch } = s.inbox.position()

      sock.send(
        JSON.stringify({
          type: 'join',
          room: s.keys.roomId,
          uid: s.keys.tag(s.uid),
          lastSeenId,
          epoch,
        }),
      )
    },
    frame: (sock, data) => received(s, sock, data),
    down: () => s.report('onState', false, s.lastError, false),
    failed: message => s.report('onState', false, message, true),
  }
}

function received(s: Session, sock: WebSocket, data: unknown) {
  let m: Frame

  try {
    m = JSON.parse(data as string)
  } catch {
    return // not ours
  }

  if (m.type === 'joined') {
    joined(s, sock, m)
  } else if (m.type === 'msg') {
    s.inbox.msg(m)
  } else if (m.type === 'limit' && s.link.phase === 'joined' && isLimit(m.message)) {
    s.report('onLimit', m.message)
  } else if (m.type === 'error') {
    refused(s, sock, m)
  }
}

/** The join went through: everything about the room is told, then the says not yet echoed go again. */
function joined(s: Session, sock: WebSocket, m: Frame) {
  s.link.joined()
  s.lastError = ''
  const members = Number(m.members) || 0
  console.log(`relay: joined, ${members} in the room`)

  if (s.inbox.joined(m.epoch)) {
    s.report('onReset')
  }

  s.report('onMembers', members)
  s.report('onLimit', isLimit(m.limit) ? m.limit : '')

  if (Number.isSafeInteger(m.left) && m.left >= 0) {
    s.report('onQuota', m.left, Number.isSafeInteger(m.cap) ? m.cap : 0)
  }

  s.report('onState', true, '', false)

  if (s.link.phase !== 'joined') {
    return // closed from inside a callback
  }

  const dropped = s.outbox.resend(sock)

  if (dropped) {
    s.report('onUndelivered', dropped)
  }
}

/** Before the join, an error is a refusal (retried with backoff unless fatal); after it, the link itself is fine. */
function refused(s: Session, sock: WebSocket, m: Frame) {
  if (s.link.phase === 'joined') {
    return notice(s, m)
  }

  const message = String(m.message ?? 'server error')

  if (FATAL.has(message)) {
    return s.link.fail(message)
  }

  s.lastError = message // kept on screen while retrying with backoff (e.g. room is full)
  s.link.drop(sock)
}

function notice(s: Session, m: Frame) {
  console.warn('relay:', m.message) // e.g. "slow down": the link itself is fine

  if (!isLimit(m.message)) {
    return s.report('onNotice', String(m.message ?? ''))
  }

  s.outbox.clear() // refused for the rest of the day: a resend after a reconnect would only be refused again
  s.report('onLimit', m.message)
}
