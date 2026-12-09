// The glasses display: draws the messages (newest first) into the body container and the status into the header.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { queued } from '../platform/bridge'
import { createTimers } from '../shared/timers'
import type { RelayMsg } from '../shared/types'
import { type HeaderLine, type HeaderView, LIVE } from '../state/status'
import { type Feed, type FeedChange, HIDDEN_VIEW, LIVE_VIEW, type View, afterChange, feedRows, flip, render } from './feedView'
import { type MenuItem, rebuildPage } from './page'
import { type Container, createWriter } from './writer'

// --- types ---

export interface DisplayOptions {
  /** A message of this user: not counted as new while the text is hidden. */
  mine?(m: RelayMsg): boolean
  /** Mark a new message in the header while the text is hidden. */
  alert?(): boolean
}

// --- constants ---

const REDRAW_MS = 120 // debounce display writes: the BLE render queue is slow
const FLIP_MS = 40 // a swipe should answer quickly
const IGNORE_AFTER_WRITE = 150 // ms: the glasses send false swipe events right after a redraw
const FLIP_PAUSE = 350 // ms between two page flips: one swipe can bounce more than once

/**
 * Redraws the page from `header(view)` and `feed` when schedule() is called; writes are debounced and skipped if unchanged.
 *
 * The rows are the messages newest first (a message reads top to bottom). The live page shows the first rows. A swipe
 * "older" at its end opens a history page: as many rows as one write holds, scrolled by the firmware itself. When the
 * reader hits the bottom (or the top) of a history page the next (previous) page is written, overlapping by a few rows.
 * While a history page is open new messages are not written (that would throw the reader to the top): the header
 * counts them, and the page is rewritten when the reader comes back. Hidden text: a blank body, the header counts the
 * messages of others. The pages and the counts: feedView.ts; the writes: writer.ts.
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- a factory: its state and short inner functions live in one closure
export function createDisplay(
  bridge: EvenAppBridge,
  /** The header as data (state/status.ts glassesHeader) for the page in `view`. */
  header: (view: HeaderView) => HeaderLine,
  feed: Feed,
  opts: DisplayOptions = {},
) {
  const writer = createWriter(bridge, again)
  const timer = createTimers() // the one redraw waiting
  let due = Infinity // when the waiting redraw runs (performance.now()); Infinity = none is waiting
  let view: View = LIVE_VIEW
  let seen = { generation: -1, added: 0 } // the feed at the last redraw (or when the text was hidden)
  let flipAt = 0

  // --- the feed ---

  /** How the feed changed since it was last seen; it is seen now. */
  function takeChange(): FeedChange {
    const { generation, added, list } = feed
    const replaced = generation !== seen.generation || seen.added === 0
    const fresh = replaced ? 0 : Math.min(added - seen.added, list.length)
    seen = { generation, added }

    return { replaced, fresh }
  }

  // --- redrawing ---

  /** Redraws in `delay` ms: one redraw waits at a time, the sooner one wins (it reads everything then). */
  function schedule(delay = REDRAW_MS) {
    const at = performance.now() + delay

    if (at >= due) {
      return
    }

    timer.clear() // a swipe is waiting behind a slower redraw: answer sooner
    due = at
    timer.after(delay, redraw)
  }

  function redraw() {
    due = Infinity
    const list = feed.list
    const now = performance.now()
    const scene = { list, rows: feedRows(list), limit: writer.limit, now, alert: opts.alert?.() ?? true }
    view = afterChange(view, takeChange(), scene, m => opts.mine?.(m) ?? false)

    const frame = render(scene, view, header)
    void writer.write('head', frame.head)

    if (frame.body !== null) {
      void writer.write('body', frame.body)
    }

    if (view.kind === 'history') {
      view = { ...view, redraw: false }
    }

    if (frame.wakeAt) {
      schedule(frame.wakeAt - now)
    }
  }

  /** A write failed: draw again in `delay` ms; a history page is written again too. */
  function again(which: Container, delay: number) {
    if (which === 'body' && view.kind === 'history') {
      view = { ...view, redraw: true }
    }

    schedule(delay)
  }

  // --- what the reader does ---

  /**
   * The reader hit the edge of the text and the glasses sent a swipe event: `older` (going down the rows) or
   * `newer`. On the live page every swipe is such an event, there is nothing to scroll there.
   */
  function edge(dir: 'older' | 'newer') {
    const now = performance.now()

    if (now - writer.bodyAt < IGNORE_AFTER_WRITE || now - flipAt < FLIP_PAUSE) {
      return
    }

    const next = flip(view, dir, feedRows(feed.list), writer.limit)

    if (!next) {
      return
    }

    view = next
    flipAt = now
    schedule(FLIP_MS)
  }

  /** Back to the live page (a new recording starts); hidden text stays hidden. */
  function follow() {
    if (view.kind === 'history') {
      view = LIVE_VIEW
    }

    schedule()
  }

  /** Hides the text (the header stays and counts the new messages) or shows the live page again. */
  function setHidden(on: boolean) {
    if (on === (view.kind === 'hidden')) {
      return
    }

    writer.forget('body') // the body is written again whichever way

    if (on) {
      seen = { generation: feed.generation, added: feed.added } // what is on the screen now is not new
    }

    view = on ? HIDDEN_VIEW : LIVE_VIEW
    schedule()
  }

  /**
   * Builds the page again with this menu (its labels are fixed at creation, e.g. a language change): everything is
   * written again, a history page goes back to the live page, hidden text stays hidden.
   */
  async function relabel(menu: MenuItem[]) {
    if (!(await queued(() => rebuildPage(bridge, header(LIVE).left, menu)))) {
      return
    }

    writer.reset()
    follow()
  }

  // --- the public object ---

  return {
    schedule,
    edge,
    relabel,
    follow,
    hidden: () => view.kind === 'hidden',
    setHidden,
  }
}

export type Display = ReturnType<typeof createDisplay>
