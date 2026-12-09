// What goes over the link (link.ts): the join frame out, the relay's frames in. Protocol: packages/relay-core/src/protocol.ts.
// A frame moves the link (joined, a refusal retried with backoff, a fatal one) and is reported through the client's
// callbacks; nothing in a frame is trusted: a message of the relay is shown only if the protocol defines it.
import {
  CLIENT_MESSAGES,
  ERR_BAD_ROOM,
  ERR_DENIED,
  ERR_OLD_CLIENT,
  ERR_ORIGIN,
  LIMIT_MESSAGES,
} from 'walkie-relay-core/protocol'

import type { RelayMsg } from '@/features/messages'

import type { RoomKeys } from './crypto'
import type { createInbox } from './inbox'
import type { Link, LinkEvents } from './link'
import type { createOutbox } from './outbox'

/** What the relay client reports (the callbacks of RelayOpts in api/relay.ts). */
export interface RelayEvents {
  onMsg(m: RelayMsg): void
  /** Server restarted (new epoch): the caller should drop its feed. Fires before onMsg. */
  onReset(): void
  /** People in the room (us included): at the join, then whenever somebody joins, leaves or drops. */
  onMembers?(n: number): void
  /** Messages we missed while away are no longer kept by the relay: the history has a gap. Told after onState. */
  onTruncated?(): void
  /** The relay refused something while the link is fine ("slow down"): worth telling the user. Only known messages. */
  onNotice?(message: string): void
  /**
   * A daily limit is reached ('room limit reached for today', 'daily limit for your address'): nothing more goes
   * through until the next UTC day. '' = no limit (said at every join). Not sent again by the client, so not retried.
   */
  onLimit?(message: string): void
  /** The relay refused one of our says (a limit, "slow down", too long): its text. Told after onNotice or onLimit. */
  onRefused?(text: string): void
  /** Messages the room can still take today (`cap` = its daily limit, 0 = not told: said at every join, then with every live message). */
  onQuota?(left: number, cap: number): void
  /** Messages that could not be delivered for a minute (offline, then back): they are dropped, not resent. */
  onUndelivered?(count: number): void
  /**
   * connected = false: `error` is the server's last refusal ('room is full', kept while retrying) or '' when the
   * link just dropped (or the refusal was not one the protocol knows). fatal = no more retries ('bad room code',
   * 'access denied', 'origin not allowed', 'invalid server address').
   */
  onState(connected: boolean, error: string, fatal: boolean): void
}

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

// Server errors that a retry cannot fix. Others ('room is full', 'server busy') are retried with backoff. A refused
// origin is closed with 4401 like a wrong key: retrying cannot change the page's origin.
const FATAL = new Set([ERR_BAD_ROOM, ERR_DENIED, ERR_OLD_CLIENT, ERR_ORIGIN])
const KNOWN = new Set<unknown>(CLIENT_MESSAGES)

/** The relay's own answers that are a known daily limit (anything else is not trusted as one). */
export const isLimit = (message: unknown): message is string =>
  LIMIT_MESSAGES.includes(message as string)

/** The relay's message if the protocol defines it, else '': free text from the relay never reaches the screen. */
const knownMessage = (message: unknown): string => (KNOWN.has(message) ? (message as string) : '')

/** The relay's message for the log: an unknown one cut short and escaped. */
const logged = (message: unknown) =>
  knownMessage(message) || JSON.stringify(String(message).slice(0, 80))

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
  } else if (m.type === 'msg' && s.link.phase === 'joined') {
    s.inbox.msg(m) // before its socket's join a msg has no known epoch (the relay sends joined first): dropped
  } else if (m.type === 'members' && s.link.phase === 'joined') {
    headCount(s, m)
  } else if (m.type === 'limit' && s.link.phase === 'joined' && isLimit(m.message)) {
    s.report('onLimit', m.message)
  } else if (m.type === 'error') {
    refused(s, sock, m)
  }
}

/** Somebody joined, left or dropped: the relay tells the others the new head count. */
function headCount(s: Session, m: Frame) {
  if (Number.isSafeInteger(m.members) && m.members >= 0) {
    s.report('onMembers', m.members)
  }
}

/** The join went through: everything about the room is told, then the says not yet echoed go again. */
function joined(s: Session, sock: WebSocket, m: Frame) {
  s.link.joined()
  s.lastError = ''
  const members = Number(m.members) || 0
  console.log(`relay: joined, ${members} in the room`)

  const reset = s.inbox.joined(m.epoch)

  if (reset) {
    s.report('onReset')
  }

  s.report('onMembers', members)
  s.report('onLimit', isLimit(m.limit) ? m.limit : '')

  if (Number.isSafeInteger(m.left) && m.left >= 0) {
    s.report('onQuota', m.left, Number.isSafeInteger(m.cap) ? m.cap : 0)
  }

  s.report('onState', true, '', false)

  // Only a gap after a position we really had: a first join (or an app restart, or a reset) starts from 0, and a
  // room with more messages than the relay keeps would always say so.
  if (m.truncated === true && !reset && s.inbox.position().lastSeenId > 0) {
    s.report('onTruncated') // after onState: a link change ends the header note
  }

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

  const message = knownMessage(m.message)

  if (FATAL.has(message)) {
    return s.link.fail(message)
  }

  console.warn('relay: refused,', logged(m.message))
  s.lastError = message // kept on screen while retrying with backoff (e.g. room is full); '' = an unknown refusal
  s.link.drop(sock)
}

/**
 * After the join an error refuses one of our says (e.g. "slow down"): the link itself is fine. The relay answers the
 * frames of a socket in order, so it is about the oldest say not echoed yet: that one is dropped from the outbox.
 */
function notice(s: Session, m: Frame) {
  console.warn('relay:', logged(m.message))
  const message = knownMessage(m.message)
  const text = s.outbox.refused()

  if (isLimit(message)) {
    s.outbox.clear() // refused for the rest of the day: a resend after a reconnect would only be refused again
    s.report('onLimit', message)
  } else if (message) {
    s.report('onNotice', message)
  }

  if (text) {
    s.report('onRefused', text)
  }
}
