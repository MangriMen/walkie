// What is on the glasses: one view of the feed (live, a history page, hidden), drawn by one debounced redraw. The
// view after a feed change and the frame for it: feedView.ts; the writes: writer.ts. What the reader does (swipes,
// hiding the text): display.ts.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

import type { HeaderLine, HeaderView } from '@/features/status'
import { createSoonest } from '@/shared/utils'

import { type Container, type Writer, createWriter } from '../api/writer'
import {
  type Feed,
  type FeedChange,
  LIVE_VIEW,
  type View,
  afterChange,
  feedRows,
  render,
} from '../model/feedView'
import type { DisplayOptions } from './display'

export interface Painter {
  /** The view on the glasses (or about to be: a redraw may be waiting). */
  readonly view: View
  readonly writer: Writer
  /** Redraws in `delay` ms: one redraw waits at a time, the sooner one wins (it reads everything then). */
  schedule(delay?: number): void
  /** Shows `next`: redrawn in `delay` ms. */
  show(next: View, delay?: number): void
  /** What is in the feed now is not new (the text is being hidden: the header counts only what comes after). */
  seeAll(): void
}

const REDRAW_MS = 120 // debounce display writes: the BLE render queue is slow

/** What one redraw looks at: the feed as it is now, the writer's limit, the clock and the alert setting. */
function sceneOf(list: Feed['list'], limit: number, now: number, opts: DisplayOptions) {
  return { list, rows: feedRows(list), limit, now, alert: opts.alert?.() ?? true }
}

export function createPainter(
  bridge: EvenAppBridge,
  header: (view: HeaderView) => HeaderLine,
  feed: Feed,
  opts: DisplayOptions,
): Painter {
  const writer = createWriter(bridge, again)
  const soon = createSoonest(redraw)
  let view: View = LIVE_VIEW
  let seen = { generation: -1, added: 0 } // the feed at the last redraw (or when the text was hidden)

  /** How the feed changed since it was last seen; it is seen now. */
  function takeChange(): FeedChange {
    const { generation, added, list } = feed
    const grew = added - seen.added
    // An empty feed filled by a burst (2+) is a backlog; one message into an empty feed is a new message.
    const replaced = generation !== seen.generation || (seen.added === 0 && grew > 1)
    const fresh = replaced ? 0 : Math.min(grew, list.length)
    seen = { generation, added }

    return { replaced, fresh }
  }

  function schedule(delay = REDRAW_MS) {
    soon(delay)
  }

  function redraw() {
    const list = feed.list
    const now = performance.now()
    const scene = sceneOf(list, writer.limit, now, opts)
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

  return {
    get view() {
      return view
    },
    writer,
    schedule,
    show(next, delay) {
      view = next
      schedule(delay)
    },
    seeAll() {
      seen = { generation: feed.generation, added: feed.added }
    },
  }
}
