// What the app knows right now: one object, written by the modules in this folder and read by the status code.
import { t } from '../shared/i18n'

/** A text shown later. A function is worded again when the language changes, so a stored message is translated too. */
export type Msg = string | (() => string)
export const msg = (m: Msg) => (typeof m === 'function' ? m() : m)

export const state = {
  /** The link to the room: '' = no room, 'connecting', 'ok', or an error text. */
  conn: '' as Msg,
  /** A short hint in the glasses header, cleared by the next state change or after a few seconds. */
  note: '',
  /** The error on the phone status line (glasses page, speech model or recognizer); sticky until the next recording. */
  error: '' as Msg,
  /** Why we are back on the join screen (bad server address, access denied); cleared by a join. */
  joinNotice: '' as Msg,
  /** The room secret as typed; '' = none. */
  room: '',
  /** Its short check code: the same on every phone with the right secret. */
  roomLabel: '',
  /** People in the room as far as we know (0 = unknown). */
  members: 0,
  /** A daily limit reached (the server's text, '' = none) and the UTC day it holds for. */
  limit: '',
  limitDay: '',
  /** Messages the room can still take today (-1 = unknown), its daily limit (0 = unknown) and the UTC day they hold for. */
  roomLeft: -1,
  roomCap: 0,
  roomLeftDay: '',
  /** The glasses' battery, 0-100 (-1 = unknown), and whether they are charging. */
  battery: -1,
  charging: false,
  /** Our own user id on the glasses account: our messages are recognised by it. */
  myUid: -1,
}

/** The daily limit that is still in force ('' = none): it ends with the UTC day. */
export const limitNow = () => (state.limit && state.limitDay === new Date().toISOString().slice(0, 10) ? state.limit : '')

/** Messages the room can still take today, -1 when unknown (the count belongs to one UTC day). */
export const roomLeftNow = () => (state.roomLeftDay === new Date().toISOString().slice(0, 10) ? state.roomLeft : -1)

/** The room is within a tenth of its daily limit (or 50 messages): worth a word on the glasses. */
export const roomLow = () => {
  const left = roomLeftNow()
  return left >= 0 && state.roomCap > 0 && left <= Math.max(50, state.roomCap / 10)
}

/** Kept by identity, so a speech model becoming ready does not clear this error (see recognizer.ts). */
export const pageError = () => t('pageError')
