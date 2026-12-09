// The two status texts derived from the state: the glasses header (one line) and the phone status line. Pure: they
// draw nothing and depend on nothing but the state, the clock given (ms, Date.now()) and the language.
import { type Key, lang, t, tr } from '@/shared/i18n'

import {
  type Conn,
  type State,
  LABEL_DERIVING,
  limitNow,
  msg,
  noteNow,
  roomLeftNow,
  roomLow,
  topError,
} from './model'

// --- types ---

/** What the glasses page shows besides the status: the decoration of the header depends on it. */
export type HeaderView =
  /** The newest rows; `older`: there are older messages below. */
  | { kind: 'live'; older: boolean }
  /** A history page `top` rows down; `pending` messages came while it was open. */
  | { kind: 'history'; top: number; pending: number }
  /** The text is hidden: `unread` messages of others came, `marked`: say a new one came. */
  | { kind: 'hidden'; unread: number; marked: boolean }

/** The glasses header as data: the display lays it out (the right end by pixel width). */
export interface HeaderLine {
  left: string
  /** What may go to the right end, the most wanted first: the first that fits is shown, none if none fits. */
  right: string[]
  /** ms until the line changes by itself (a note runs out); 0 = never. */
  wakeIn: number
}

/** The phone: the notice under the join form (outside a room), or the status line (the dot, why, the check code). */
export type PhoneStatus =
  | { kind: 'notice'; text: string }
  | {
      kind: 'status'
      dot: 'connecting' | 'listening' | 'paused' | 'error'
      text: string
      check: string
    }

// --- constants ---

export const LIVE: HeaderView = { kind: 'live', older: false }

/** The slow key derivation is worth a line only from this long (ms). */
const CRYPTO_SLOW_MS = 3000

// --- the glasses header ---

/** The glasses header for the page in `view`. Derived from the state, so a reconnect cannot overwrite "listening…". */
export function glassesHeader(s: State, now: number, view: HeaderView = LIVE): HeaderLine {
  const until = s.note.until - now

  return { ...framed(headerText(s, now), batteryCorner(s), view), wakeIn: until > 0 ? until : 0 }
}

/** The status text of the header with what `view` adds to it, and the battery `corner` for the right end. */
export function framed(text: string, corner: string, view: HeaderView): Omit<HeaderLine, 'wakeIn'> {
  if (view.kind === 'hidden') {
    const note = `${view.marked ? '● ' : ''}${t(view.unread ? 'hiddenNew' : 'hiddenNone', { n: view.unread })}`

    return { left: `${text} · ${note}`, right: [corner] }
  }

  if (view.kind === 'history') {
    return {
      left: `${text} · -${view.top}${view.pending ? ` · +${view.pending}` : ''}`,
      right: [corner],
    }
  }

  // the feed reads newest first: with two messages or more the right end says where the older ones are, after the battery
  const older = view.older ? t('olderBelow') : ''

  return { left: text, right: [[corner, older].filter(Boolean).join(' · '), older, corner] }
}

/** The status part of the header, without the decoration of the view. */
function headerText(s: State, now: number): string {
  if (!s.room) {
    return t('noRoom')
  }

  const label = `#${s.roomLabel}`

  if (s.phase === 'rec') {
    return `${label} ${t('gListening')}`
  }

  if (s.phase === 'stt') {
    return `${label} ${t('gTranscribing')}`
  }

  if (s.conn.kind === 'ok') {
    return `${label} ${connectedText(s, now)}`
  }

  if (s.conn.kind === 'connecting') {
    return `${label} ${t('gConnecting')}`
  }

  return `${label} ${connText(s.conn)}`
}

/** Connected: the daily limit, else the model, the note or the hint, and how few messages are left. */
function connectedText(s: State, now: number): string {
  const limit = limitNow(s, now)

  if (limit) {
    return t(`g.${limit}` as Key) // the short form: the full text does not fit the header
  }

  const note = noteNow(s, now)
  const model = msg(s.modelLabel)
  const hint = note || (model ? t('tapToTalk') : t('pickOnPhone'))
  const left = !note && roomLow(s, now) ? ` · ${t('gLeft', { n: roomLeftNow(s, now) })}` : '' // next to the hint, not instead of it

  return `${model ? `${model} · ` : ''}${hint}${left}`
}

/** The glasses' battery for the right end of the header ("85%", "+85%" while charging); '' = not told. */
function batteryCorner(s: State): string {
  return s.battery < 0 ? '' : `${s.charging ? '+' : ''}${s.battery}%`
}

// --- the phone status line ---

/** The phone status line (outside a room: the notice under the join form). */
export function phoneStatus(s: State, now: number): PhoneStatus {
  if (!s.room) {
    return { kind: 'notice', text: msg(s.joinNotice || topError(s)) }
  }

  const check = s.roomLabel === LABEL_DERIVING ? '' : s.roomLabel
  const line = (
    dot: Extract<PhoneStatus, { kind: 'status' }>['dot'],
    text: string,
  ): PhoneStatus => ({
    kind: 'status',
    dot,
    text,
    check,
  })

  // The dot says the state; the line under the code says why, when there is something to say.
  if (s.phase === 'rec') {
    return line('listening', t('recording'))
  }

  if (s.phase === 'stt') {
    return line('connecting', t('transcribing'))
  }

  const error = topError(s)

  if (error) {
    return line('error', msg(error))
  }

  if (s.conn.kind === 'connecting') {
    return line('connecting', t('connecting'))
  }

  if (s.conn.kind !== 'ok') {
    return line('error', connText(s.conn) || t('reconnecting'))
  }

  const limit = limitNow(s, now)

  if (limit) {
    return line('error', tr(limit))
  }

  return line('paused', connectedLine(s, now))
}

/** Connected: "only you here", the messages left today, the battery, a slow key derivation; joined by dots. */
function connectedLine(s: State, now: number): string {
  return [s.members === 1 ? t('onlyYou') : '', quotaLine(s, now), batteryLine(s), cryptoLine(s)]
    .filter(Boolean)
    .join(' · ')
}

/** "1234 messages left today" once the relay has said so. */
function quotaLine(s: State, now: number): string {
  const left = roomLeftNow(s, now)

  return left >= 0 ? t('leftToday', { n: left }) : ''
}

function batteryLine(s: State): string {
  return s.battery < 0 ? '' : t(s.charging ? 'glassesCharging' : 'glassesBattery', { n: s.battery })
}

/** "crypto: slow (4.2 s)" only when the key derivation fell back to the slow JS path; the normal case is not worth a line. */
function cryptoLine(s: State): string {
  const info = s.crypto

  return info && info.path !== 'fast' && info.ms >= CRYPTO_SLOW_MS
    ? `${t('crypto', { path: t('cryptoSlow') })} (${secondsText(info.ms)})`
    : ''
}

// --- shared ---

/** The text of a link that is not up ('' = no link). */
function connText(conn: Conn): string {
  return conn.kind === 'error' ? msg(conn.text) : ''
}

/** "1.8 s" / "1,8 с" */
function secondsText(ms: number): string {
  const seconds = new Intl.NumberFormat(lang(), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(ms / 1000)

  return `${seconds} ${t('secShort')}`
}
