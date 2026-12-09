// The glasses display: draws the messages (newest first) into the body container and the status into the header.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

import type { RelayMsg } from '@/features/messages'
import { type HeaderLine, type HeaderView, LIVE } from '@/features/status'
import { queued } from '@/platform/bridge'

import { type Feed, HIDDEN_VIEW, LIVE_VIEW, feedRows, flip } from '../model/feedView'
import { type MenuItem, rebuildPage } from '../model/page'
import { createPainter } from './painter'

// --- types ---

export interface DisplayOptions {
  /** A message of this user: not counted as new while the text is hidden. */
  mine?(m: RelayMsg): boolean
  /** Mark a new message in the header while the text is hidden. */
  alert?(): boolean
}

// --- constants ---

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
 * messages of others. The view and its one debounced redraw: painter.ts; the pages and the counts: feedView.ts; the
 * writes: writer.ts. Here: what the reader does (swipes at the edges, hiding the text, a new menu).
 */
export function createDisplay(
  bridge: EvenAppBridge,
  /** The header as data (status/model/status.ts glassesHeader) for the page in `view`. */
  header: (view: HeaderView) => HeaderLine,
  feed: Feed,
  opts: DisplayOptions = {},
) {
  const painter = createPainter(bridge, header, feed, opts)
  const { writer } = painter
  let flipAt = 0

  /**
   * The reader hit the edge of the text and the glasses sent a swipe event: `older` (going down the rows) or
   * `newer`. On the live page every swipe is such an event, there is nothing to scroll there.
   */
  function edge(dir: 'older' | 'newer') {
    const now = performance.now()

    if (now - writer.bodyAt < IGNORE_AFTER_WRITE || now - flipAt < FLIP_PAUSE) {
      return
    }

    const next = flip(painter.view, dir, feedRows(feed.list), writer.limit)

    if (!next) {
      return
    }

    flipAt = now
    painter.show(next, FLIP_MS)
  }

  /** Back to the live page (a new recording starts); hidden text stays hidden. */
  function follow() {
    painter.show(painter.view.kind === 'history' ? LIVE_VIEW : painter.view)
  }

  /** Hides the text (the header stays and counts the new messages) or shows the live page again. */
  function setHidden(on: boolean) {
    if (on === (painter.view.kind === 'hidden')) {
      return
    }

    writer.forget('body') // the body is written again whichever way

    if (on) {
      painter.seeAll() // what is on the screen now is not new
    }

    painter.show(on ? HIDDEN_VIEW : LIVE_VIEW)
  }

  /**
   * Builds the page again with this menu (its labels are fixed at creation, e.g. a language change): everything is
   * written again, a history page goes back to the live page, hidden text stays hidden.
   * Never rejects: false when the glasses did not take the new page (the caller may try again).
   */
  async function relabel(menu: MenuItem[]): Promise<boolean> {
    try {
      if (!(await queued(() => rebuildPage(bridge, header(LIVE).left, menu)))) {
        return false
      }
    } catch (err) {
      console.error('relabel failed:', err)

      return false
    }

    writer.reset()
    follow()

    return true
  }

  return {
    /** Redraws soon (debounced): the feed or the header changed. */
    schedule: () => painter.schedule(),
    edge,
    relabel,
    follow,
    hidden: () => painter.view.kind === 'hidden',
    setHidden,
  }
}

export type Display = ReturnType<typeof createDisplay>
