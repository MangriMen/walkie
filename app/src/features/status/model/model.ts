// What the app knows right now: the State type, its first value, and the values derived from it. Written through the
// store (store.ts) by the controllers in app/; read by status.ts.
import { utcDay } from '@/shared/utils'

import type { Store } from './store'

// --- types ---

/** A text shown later. A function is worded again when the language changes, so a stored message is translated too. */
export type Msg = string | (() => string)

/** Push-to-talk: rec = the mic is on; stt = waiting for the transcript (one utterance at a time). */
export type Phase = 'idle' | 'rec' | 'stt'

/** The link to the room. A fatal error is not retried (Leave goes back); the others are, with the text as it is now. */
export type Conn =
  | { kind: 'none' }
  | { kind: 'connecting' }
  | { kind: 'ok' }
  | { kind: 'error'; text: Msg; fatal: boolean }

/** The errors for the phone status line, one per source ('' = none). The phone shows one: see topError(). */
export interface Errors {
  /** The glasses page could not be built. */
  page: Msg
  /** The speech model: none chosen, not downloaded, failed to load. */
  model: Msg
  /** The recognizer failed while working. */
  stt: Msg
}

/** A short hint in the glasses header, shown until `until` (ms, Date.now()). */
export interface Note {
  text: string
  until: number
}

export interface State {
  /** Push-to-talk phase. */
  phase: Phase
  conn: Conn
  /** A hint in the glasses header: until the next phase change, link change or note, or NOTE_MS. */
  note: Note
  /** Sticky until the next recording (a model error also until the model works). */
  errors: Errors
  /** Why we are back on the join screen (bad server address, access denied); cleared by a join. */
  joinNotice: Msg
  /** The language label of the chosen speech model ('' = none chosen). */
  modelLabel: Msg
  /** The room secret as typed; '' = none. */
  room: string
  /** Its short check code: the same on every phone with the right secret (LABEL_DERIVING = the key is still being derived). */
  roomLabel: string
  /** How the last key derivation ran; null = none yet. */
  crypto: { path: 'fast' | 'slow'; ms: number } | null
  /** People in the room as far as we know (0 = unknown). */
  members: number
  /** A daily limit reached (the server's text, '' = none) and the UTC day it holds for. */
  limit: string
  limitDay: string
  /** Messages the room can still take today (-1 = unknown), its daily limit (0 = unknown) and the UTC day they hold for. */
  roomLeft: number
  roomCap: number
  roomLeftDay: string
  /** The glasses' battery, 0-100 (-1 = unknown), and whether they are charging. */
  battery: number
  charging: boolean
  /** Our own user id on the glasses account: our messages are recognised by it. */
  myUid: number
  /** The app is in the foreground (the clock may have moved on while it was not). */
  foreground: boolean
}

export type AppStore = Store<State>

// --- constants ---

/** How long a header note stays. */
export const NOTE_MS = 5000

export const NO_NOTE: Note = { text: '', until: 0 }

/** `roomLabel` while the key is still being derived: no check code to show yet. */
export const LABEL_DERIVING = '…'

/** The room counts as low within this many messages of the daily limit, or within this share of it, whichever is more. */
const LOW_MIN_LEFT = 50
const LOW_SHARE = 1 / 10

export const NO_ERRORS: Errors = { page: '', model: '', stt: '' }

export function initialState(): State {
  return {
    phase: 'idle',
    conn: { kind: 'none' },
    note: NO_NOTE,
    errors: NO_ERRORS,
    joinNotice: '',
    modelLabel: '',
    room: '',
    roomLabel: '',
    crypto: null,
    members: 0,
    limit: '',
    limitDay: '',
    roomLeft: -1,
    roomCap: 0,
    roomLeftDay: '',
    battery: -1,
    charging: false,
    myUid: -1,
    foreground: true,
  }
}

// --- building values ---

export const msg = (m: Msg) => (typeof m === 'function' ? m() : m)

/** A note shown for NOTE_MS from now; '' = none. */
export const noteOf = (text: string, now = Date.now()): Note =>
  text ? { text, until: now + NOTE_MS } : NO_NOTE

/** The patch that sets the error of one source ('' clears it). */
export const withError = (s: State, source: keyof Errors, text: Msg): Pick<State, 'errors'> => ({
  errors: { ...s.errors, [source]: text },
})

// --- derived values (now: ms, Date.now()) ---

/** The error the phone shows: the glasses page first, then the speech model, then the recognizer ('' = none). */
export const topError = (s: State): Msg => s.errors.page || s.errors.model || s.errors.stt

/** The header note, '' once its time is over. */
export const noteNow = (s: State, now: number) => (now < s.note.until ? s.note.text : '')

/** The daily limit that is still in force ('' = none): it ends with the UTC day. */
export const limitNow = (s: State, now = Date.now()) =>
  s.limit && s.limitDay === utcDay(now) ? s.limit : ''

/** Messages the room can still take today, -1 when unknown (the count belongs to one UTC day). */
export const roomLeftNow = (s: State, now = Date.now()) =>
  s.roomLeftDay === utcDay(now) ? s.roomLeft : -1

/** The room is within a tenth of its daily limit (or 50 messages): worth a word on the glasses. */
export function roomLow(s: State, now = Date.now()): boolean {
  const left = roomLeftNow(s, now)

  return left >= 0 && s.roomCap > 0 && left <= Math.max(LOW_MIN_LEFT, s.roomCap * LOW_SHARE)
}
