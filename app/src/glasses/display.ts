// The glasses display: draws the messages (newest first) into the body container and the status into the header.
import { type EvenAppBridge, TextContainerUpgrade } from '@evenrealities/even_hub_sdk'
import { getTextWidth, pxTruncate } from '@evenrealities/pretext'
import type { RelayMsg } from '../shared/types'
import { t } from '../shared/i18n'
import { type MenuItem, rebuildPage } from './page'
import { queued } from './queue'
import { INNER_W, bytes, cutBytes, rowsOf } from './rows'

// The body text area is 568x244: 9 lines of 27 px would be 243, too close, so the live page has 8 rows (216 px) and the
// firmware never scrolls it (10 lines once made it show its own scrollbar and jump). A history page is longer than the
// body on purpose: the firmware scrolls it natively (smooth), and sends a swipe event only when the reader hits its edge.
const VIEW = 8
const OVERLAP = 3 // rows a neighbouring history page repeats, so that the reader does not lose the place
// Every write of the body resets its scroll to the top (checked), and one write holds about 2000 BYTES of UTF-8
// (1000 Cyrillic letters pass, 1100 do not).
const BODY_BYTES = 1950
const IGNORE_AFTER_WRITE = 150 // ms: the glasses send false swipe events right after a redraw
const ALERT_MS = 3000 // how long the header marks a new message while the text is hidden
const FLIP_PAUSE = 350 // ms between two page flips: one swipe can bounce more than once
const RETRY_MIN = 200 // ms before a failed write is tried again; doubles up to RETRY_MAX
const RETRY_MAX = 10_000
/**
 * Redraws the page from `header()` and `feed` when schedule() is called; writes are debounced and skipped if unchanged.
 *
 * The rows are the messages newest first (a message reads top to bottom). The live page shows the first VIEW rows. A swipe
 * "older" at its end opens a history page: as many rows as one write holds, scrolled by the firmware itself. When the
 * reader hits the bottom (or the top) of a history page the next (previous) page is written, overlapping by a few rows.
 * While a history page is open new messages are not written (that would throw the reader to the top): the header
 * counts them, and the page is rewritten when the reader comes back.
 */
/** `left` and `right` in one line, `right` at the far end (spaces by pixel width); dropped when there is no room for it. */
export function rightAligned(left: string, right: string): string {
  const gap = Math.floor((INNER_W - 4 - getTextWidth(left) - getTextWidth(right)) / getTextWidth(' '))
  return gap >= 2 ? `${left}${' '.repeat(gap)}${right}` : left
}

/** `left` with the first of `rights` that has room at the far end (the most wanted first); `left` alone when none has. */
export function withRight(left: string, ...rights: string[]): string {
  for (const r of rights) {
    if (!r) continue
    const line = rightAligned(left, r)
    if (line !== left) return line
  }
  return left
}

export function createDisplay(
  bridge: EvenAppBridge,
  header: () => string,
  feed: readonly RelayMsg[],
  corner: () => string = () => '',
  /** `mine`: a message of this user (not counted as new while the text is hidden); `alert`: mark a new one in the header. */
  opts: { mine?: (m: RelayMsg) => boolean; alert?: () => boolean } = {},
) {
  let renderTimer: number | null = null
  const lastText = { body: '', head: '' }
  let top = -1 // index in the rows of the first row of the open history page; -1 = the live page
  let pageDirty = false // the body must be written although a history page is open (a page flip)
  let pending = 0 // messages that came while a history page was open
  let lastNewest: RelayMsg | undefined // the newest message at the last redraw: the history position is kept relative to it
  let hidden = false // the body is blank, the header counts the new messages
  let unread = 0 // messages of others that came while the text was hidden
  let alertUntil = 0
  let limit = BODY_BYTES
  let writeDone = 0
  let flipAt = 0
  let failures = 0 // writes failed in a row (reset by a success): the retry delay grows with it

  const rows = () =>
    feed
      .map((m, i) => rowsOf(m, feed[i - 1]))
      .reverse()
      .flat() // each message knows the one before it
  /** End (exclusive) of the history page that starts at row `from`. */
  const pageEnd = (all: string[], from: number) => {
    let used = 0
    let end = from
    while (end < all.length && used + bytes(all[end]) + 1 <= limit) used += bytes(all[end++]) + 1
    return Math.max(end, from + 1)
  }

  function write(which: 'body' | 'head', text: string) {
    const content = cutBytes(which === 'body' ? text : pxTruncate(text, INNER_W), which === 'body' ? limit : 300)
    if (content === lastText[which]) return
    lastText[which] = content // what is queued, not only what is acked: A -> B -> A must not skip the last A
    const failed = () => {
      lastText[which] = '' // forces a rewrite
      schedule(Math.min(RETRY_MAX, RETRY_MIN * 2 ** failures++)) // try again, slower each time: glasses may be gone
    }
    const refused = () => {
      // One write may be refused when the limit is lower than we think: halve the budget and try again
      if (which === 'body' && bytes(content) > 300 && limit > 300) {
        limit = Math.max(300, limit >> 1)
        console.warn('glasses refused', bytes(content), 'bytes, limit is now', limit)
        pageDirty = true
      }
      failed()
    }
    queued(() =>
      bridge.textContainerUpgrade(
        new TextContainerUpgrade(
          which === 'body'
            ? { containerID: 1, containerName: 'transcript', content }
            : { containerID: 2, containerName: 'head', content },
        ),
      ),
    ).then(
      ok => {
        if (!ok) return refused()
        failures = 0
        if (which === 'body') writeDone = performance.now()
      },
      failed, // the error is already logged by queued(); a timeout says nothing about the size limit
    )
  }

  let renderAt = 0
  function schedule(delay = 120) {
    const due = performance.now() + delay
    if (renderTimer !== null) {
      if (due >= renderAt) return
      clearTimeout(renderTimer) // a swipe is waiting behind a slower redraw: answer sooner
    }
    renderAt = due
    renderTimer = window.setTimeout(() => {
      renderTimer = null
      const all = rows()
      if (hidden) {
        const at = lastNewest ? feed.lastIndexOf(lastNewest) : -1
        const now = performance.now()
        if (at >= 0) {
          for (const m of feed.slice(at + 1)) {
            if (opts.mine?.(m)) continue
            unread++
            alertUntil = now + ALERT_MS
          }
        }
        lastNewest = feed[feed.length - 1]
        const marked = (opts.alert?.() ?? true) && now < alertUntil
        const note = `${marked ? '● ' : ''}${t(unread ? 'hiddenNew' : 'hiddenNone', { n: unread })}`
        write('head', withRight(`${header()} · ${note}`, corner()))
        if (marked) schedule(alertUntil - now + 50) // the mark goes out by itself
        write('body', ' ')
        pageDirty = false
        return
      }
      if (top >= 0) {
        // A new message pushes everything older down by its rows: keep the page where the reader left it.
        const at = lastNewest ? feed.lastIndexOf(lastNewest) : -1
        if (at < 0 || all.length === 0) {
          top = -1 // the feed was replaced
          pending = 0
        } else {
          for (let j = at + 1; j < feed.length; j++, pending++) top += rowsOf(feed[j], feed[j - 1]).length
          top = Math.min(top, all.length - 1)
        }
      }
      lastNewest = feed[feed.length - 1]
      if (top < 0) {
        // the feed reads newest first: with two messages or more the header says where the older ones are
        // the right end: the battery, then where the older messages are
        const older = feed.length > 1 ? t('olderBelow') : ''
        write('head', withRight(header(), [corner(), older].filter(Boolean).join(' · '), older, corner()))
        write('body', all.slice(0, VIEW).join('\n') || ' ')
      } else {
        const left = `${header()} · -${top}${pending ? ` · +${pending}` : ''}`
        write('head', withRight(left, corner()))
        if (pageDirty) write('body', all.slice(top, pageEnd(all, top)).join('\n'))
      }
      pageDirty = false
    }, delay) // debounce display writes — BLE render queue is slow
  }

  function follow() {
    top = -1
    pending = 0
    schedule()
  }

  return {
    schedule,
    /**
     * The reader hit the edge of the text and the glasses sent a swipe event: `older` (going down the rows) or
     * `newer`. On the live page every swipe is such an event, there is nothing to scroll there.
     */
    edge(dir: 'older' | 'newer') {
      if (hidden) return
      const now = performance.now()
      if (now - writeDone < IGNORE_AFTER_WRITE || now - flipAt < FLIP_PAUSE) return
      const all = rows()
      if (dir === 'older') {
        if (top < 0) {
          if (all.length <= VIEW) return
          top = VIEW - OVERLAP
        } else {
          const end = pageEnd(all, top)
          if (end >= all.length) return // the oldest message is on the screen
          top = end - OVERLAP
        }
      } else {
        if (top < 0) return
        const prev = top - (VIEW - OVERLAP)
        top = prev > 0 ? prev : -1
        if (top < 0) pending = 0
      }
      flipAt = now
      pageDirty = true
      schedule(40) // a swipe should answer quickly
    },
    /** Builds the page again with this menu (its labels are fixed at creation, e.g. a language change): the page starts over from the live page. */
    async relabel(menu: MenuItem[]) {
      if (!(await queued(() => rebuildPage(bridge, header(), menu)))) return
      lastText.body = ''
      lastText.head = ''
      limit = BODY_BYTES
      follow()
    },
    /** Back to the live page (a new recording starts). */
    follow,
    hidden: () => hidden,
    /** Hides the text (the header stays and counts the new messages) or shows the live page again. */
    setHidden(v: boolean) {
      if (v === hidden) return
      hidden = v
      unread = 0
      alertUntil = 0
      if (v) lastNewest = feed[feed.length - 1] // what is on the screen now is not new
      lastText.body = '' // the body is written again whichever way
      follow()
    },
  }
}

export type Display = ReturnType<typeof createDisplay>
