// What the glasses show of the feed in each view (the live page, a history page, hidden text): the rows, the pages,
// the counts and the header line. Pure: nothing is written or timed here (display.ts decides when, writer.ts writes).
import type { RelayMsg } from '@/features/messages'
import type { HeaderLine, HeaderView } from '@/features/status'

import { bytes, rowsOf, withRight } from './rows'

// --- types ---

/** The messages the display shows, oldest first, and what tells a new message from a replaced feed (messages/lib/messages.ts). */
export interface Feed {
  readonly list: readonly RelayMsg[]
  /** Changes when the list is replaced as a whole: cleared for another room or after a server reset. */
  readonly generation: number
  /** Messages added in this generation (the list keeps only the last ones). */
  readonly added: number
}

/** What the body shows. */
export type View =
  /** The newest rows; a new message appears at the top. */
  | { kind: 'live' }
  /**
   * A history page from row `top`; `pending` messages came while it was open. `redraw`: the body does not show this page
   * yet (a flip, a failed write); otherwise it is left alone, since a write would throw the reader to the top.
   */
  | { kind: 'history'; top: number; pending: number; redraw: boolean }
  /** A blank body; `unread` messages of others came; the header marks a new one until `alertUntil` (performance.now()). */
  | { kind: 'hidden'; unread: number; alertUntil: number }

type History = Extract<View, { kind: 'history' }>
type Hidden = Extract<View, { kind: 'hidden' }>

/** How the feed changed since the last redraw. */
export interface FeedChange {
  /**
   * Replaced as a whole, or still empty at the last redraw: a room's backlog comes in as ordinary messages after the
   * feed is cleared, and none of it is new to the reader.
   */
  replaced: boolean
  /** How many messages at the end of the list are new; the whole list = nothing seen before is left in it. */
  fresh: number
}

/** What a redraw reads besides the view. */
export interface Scene {
  list: readonly RelayMsg[]
  /** feedRows(list) */
  rows: readonly string[]
  /** Bytes one body write holds. */
  limit: number
  /** performance.now() */
  now: number
  /** Mark a new message in the header while the text is hidden (the phone setting). */
  alert: boolean
}

/** One redraw: what to write and when to look again. */
export interface Frame {
  head: string
  /** null: leave the body as it is (the history page the reader is scrolling). */
  body: string | null
  /** When the header changes by itself (performance.now(): a note or the mark runs out); 0 = never. */
  wakeAt: number
}

// --- constants ---

// The body text area is 568x244: 9 lines of 27 px would be 243, too close, so the live page has 8 rows (216 px) and the
// firmware never scrolls it (10 lines once made it show its own scrollbar and jump). A history page is longer than the
// body on purpose: the firmware scrolls it natively (smooth), and sends a swipe event only when the reader hits its edge.
const VIEW = 8
const OVERLAP = 3 // rows a neighbouring history page repeats, so that the reader does not lose the place
const ALERT_MS = 3000 // how long the header marks a new message while the text is hidden
const WAKE_LATE = 50 // ms: wake a bit after the header changes, not just before

export const LIVE_VIEW: View = { kind: 'live' }

export const HIDDEN_VIEW: View = { kind: 'hidden', unread: 0, alertUntil: 0 }

// --- rows and pages ---

/** The rows of the feed, newest message first (a message reads top to bottom). */
export function feedRows(list: readonly RelayMsg[]): string[] {
  return list
    .map((m, i) => rowsOf(m, list[i - 1])) // each message knows the one before it
    .reverse()
    .flat()
}

/** End (exclusive) of the history page that starts at row `from`: as many rows as `limit` bytes hold, at least one. */
export function pageEnd(rows: readonly string[], from: number, limit: number): number {
  let used = 0
  let end = from

  while (end < rows.length && used + bytes(rows[end]) + 1 <= limit) {
    used += bytes(rows[end++]) + 1
  }

  return Math.max(end, from + 1)
}

// --- moving through the feed ---

/**
 * The view after the reader hit the edge of the text: `older` (down the rows) or `newer`. null = nothing to flip to.
 * On the live page every swipe is such an event, there is nothing to scroll there.
 */
export function flip(
  view: View,
  dir: 'older' | 'newer',
  rows: readonly string[],
  limit: number,
): View | null {
  if (view.kind === 'hidden') {
    return null
  }

  return dir === 'older' ? older(view, rows, limit) : newer(view)
}

function older(view: Exclude<View, Hidden>, rows: readonly string[], limit: number): View | null {
  if (view.kind === 'live') {
    if (rows.length <= VIEW) {
      return null // everything is on the live page
    }

    return { kind: 'history', top: VIEW - OVERLAP, pending: 0, redraw: true }
  }

  const end = pageEnd(rows, view.top, limit)

  if (end >= rows.length) {
    return null // the oldest message is on the screen
  }

  return { ...view, top: end - OVERLAP, redraw: true }
}

function newer(view: Exclude<View, Hidden>): View | null {
  if (view.kind === 'live') {
    return null
  }

  const top = view.top - (VIEW - OVERLAP)

  return top > 0 ? { ...view, top, redraw: true } : LIVE_VIEW
}

/** The view after the feed changed: a history page keeps the reader's place, hidden text counts the messages of others. */
export function afterChange(
  view: View,
  change: FeedChange,
  s: Scene,
  mine: (m: RelayMsg) => boolean,
): View {
  if (view.kind === 'history') {
    return keepPlace(view, change, s)
  }

  if (view.kind === 'hidden') {
    return countUnread(view, change, s, mine)
  }

  return view
}

/** A new message pushes everything older down by its rows: the page stays where the reader left it. */
function keepPlace(view: History, change: FeedChange, s: Scene): View {
  const { list, rows } = s

  if (change.replaced || change.fresh >= list.length) {
    return LIVE_VIEW // the page the reader was on is gone
  }

  let top = view.top

  for (let j = list.length - change.fresh; j < list.length; j++) {
    top += rowsOf(list[j], list[j - 1]).length
  }

  return { ...view, top: Math.min(top, rows.length - 1), pending: view.pending + change.fresh }
}

/** Messages of others that came while the text is hidden: counted, and the header marks them for a while. */
function countUnread(
  view: Hidden,
  change: FeedChange,
  s: Scene,
  mine: (m: RelayMsg) => boolean,
): View {
  if (change.replaced) {
    return view
  }

  const theirs = s.list.slice(s.list.length - change.fresh).filter(m => !mine(m))

  if (!theirs.length) {
    return view
  }

  return { ...view, unread: view.unread + theirs.length, alertUntil: s.now + ALERT_MS }
}

// --- the frame ---

/** What the glasses show for `view`: the header line from `header` (status/model/status.ts), the body, when to look again. */
export function render(s: Scene, view: View, header: (v: HeaderView) => HeaderLine): Frame {
  const marked = view.kind === 'hidden' && s.alert && s.now < view.alertUntil
  const line = header(headerView(view, s.rows.length > VIEW, marked))
  const wakes = [line.wakeIn > 0 ? s.now + line.wakeIn : 0, marked ? view.alertUntil : 0].filter(
    Boolean,
  )

  return {
    head: withRight(line.left, ...line.right),
    body: bodyOf(s, view),
    wakeAt: wakes.length ? Math.min(...wakes) + WAKE_LATE : 0,
  }
}

/** `rowsBelow`: rows are left below the live page (the "older" arrow points at them). */
function headerView(view: View, rowsBelow: boolean, marked: boolean): HeaderView {
  if (view.kind === 'hidden') {
    return { kind: 'hidden', unread: view.unread, marked }
  }

  if (view.kind === 'history') {
    return { kind: 'history', top: view.top, pending: view.pending }
  }

  return { kind: 'live', older: rowsBelow }
}

function bodyOf(s: Scene, view: View): string | null {
  if (view.kind === 'hidden') {
    return ' '
  }

  if (view.kind === 'live') {
    return s.rows.slice(0, VIEW).join('\n') || ' '
  }

  return view.redraw ? s.rows.slice(view.top, pageEnd(s.rows, view.top, s.limit)).join('\n') : null
}
