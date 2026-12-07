// The glasses display: a header container and a body container with the messages (newest first), and the queue
// every bridge call goes through.
import {
  type EvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  RebuildPageContainer,
  MenuContainerProperty,
  MenuItemProperty,
} from '@evenrealities/even_hub_sdk'
import { getTextWidth, pxTruncate } from '@evenrealities/pretext'
import type { RelayMsg } from './relay'

// All bridge calls go through one queue: concurrent render + storage calls can crash the BLE link.
let bridgeChain: Promise<unknown> = Promise.resolve()
// A call that hangs (flaky BLE hop, up to ~30 s) must not block everything behind it, hence the cap.
export function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = bridgeChain.then(() => {
    let t: number
    const timeout = new Promise<never>((_, rej) => (t = window.setTimeout(() => rej(new Error('bridge call timed out')), 8000)))
    return Promise.race([fn(), timeout]).finally(() => clearTimeout(t))
  })
  bridgeChain = run.catch(err => console.error('bridge call failed:', err))
  return run
}

// Two text containers (checked on the glasses: a write into the header does not move the scrolled body):
//   2 "head": 576x36, one line, never scrolls, shows the status and where in the history the reader is;
//   1 "transcript": 576x252 below it, takes the swipes, shows the messages.
const HEAD_H = 36
const PAD = 4

/** Creates the page with `head` on it (or rebuilds it, e.g. with a menu in another language). false = the glasses page could not be created. */
export async function createPage(bridge: EvenAppBridge, head: string, menu: { id: number; name: string }[] = []): Promise<boolean> {
  const box = { xPosition: 0, width: 576, borderWidth: 0, borderColor: 5, paddingLength: PAD }
  const containers = [
    new TextContainerProperty({ ...box, yPosition: HEAD_H, height: 288 - HEAD_H, containerID: 1, containerName: 'transcript', content: ' ', isEventCapture: 1 }),
    new TextContainerProperty({ ...box, yPosition: 0, height: HEAD_H, containerID: 2, containerName: 'head', content: head, isEventCapture: 0 }),
  ]
  // The menu the glasses raise on tap then long press (SDK 0.0.14+; older Even apps ignore it). Labels are fixed at creation.
  const menuObject = menu.length ? new MenuContainerProperty({ menuItems: menu.map(m => new MenuItemProperty({ itemID: m.id, itemName: m.name })) }) : undefined
  const created = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer({ containerTotalNum: 2, textObject: containers, menuObject }))
  if (created === 0) return true
  // The startup page can only be created once per app session; after a page reload (dev server HMR,
  // WebView restart) the host still holds it and rejects a second create. Rebuild instead.
  console.warn(`createStartUpPageContainer returned ${created}, rebuilding`)
  const ok = await bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: 2, textObject: containers, menuObject }))
  if (!ok) console.error(`Cannot create glasses page (create=${created}, rebuild failed)`)
  return !!ok
}

// The body text area is 568x244: 9 lines of 27 px would be 243, too close, so the live page has 8 rows (216 px) and the
// firmware never scrolls it (10 lines once made it show its own scrollbar and jump). A history page is longer than the
// body on purpose: the firmware scrolls it natively (smooth), and sends a swipe event only when the reader hits its edge.
const VIEW = 8
const OVERLAP = 3 // rows a neighbouring history page repeats, so that the reader does not lose the place
// Every write of the body resets its scroll to the top (checked), and one write holds about 2000 BYTES of UTF-8
// (1000 Cyrillic letters pass, 1100 do not).
const BODY_BYTES = 1950
const IGNORE_AFTER_WRITE = 150 // ms: the glasses send false swipe events right after a redraw
const FLIP_PAUSE = 350 // ms between two page flips: one swipe can bounce more than once
// 12 px slack: our own line breaks must never be wrapped a second time by the firmware
export const INNER_W = 576 - 2 * PAD - 12

/** Breaks `text` into rows that fit `maxW` px: at spaces, a word wider than a row is cut by characters. */
export function wrap(text: string, maxW: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) {
      const joined = line ? `${line} ${word}` : word
      if (getTextWidth(joined) <= maxW) {
        line = joined
        continue
      }
      if (line) out.push(line)
      let rest = Array.from(word)
      while (rest.length > 1 && getTextWidth(rest.join('')) > maxW) {
        let n = 1
        while (n < rest.length - 1 && getTextWidth(rest.slice(0, n + 1).join('')) <= maxW) n++
        out.push(rest.slice(0, n).join(''))
        rest = rest.slice(n)
      }
      line = rest.join('')
    }
    out.push(line)
  }
  return out
}

/**
 * Text from other people is untrusted: tabs, carriage returns, other control characters and zero-width ones
 * measure 0 px, so a row of them has no length limit and would blow the write limit.
 * They become spaces; newlines are kept only where `keepNl` says so.
 */
const CONTROL = /[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g
const CONTROL_KEEP_NL = /[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g
const clean = (text: string, keepNl = false) => text.replace(keepNl ? CONTROL_KEEP_NL : CONTROL, ' ')

const rowsCache = new WeakMap<RelayMsg, string[]>()
function rowsOf(m: RelayMsg): string[] {
  let rows = rowsCache.get(m)
  if (!rows) {
    const name = clean(m.name).slice(0, 10)
    rows = wrap(`${name}: ${clean(m.text, true)}`, INNER_W)
    rowsCache.set(m, rows)
  }
  return rows
}

const encoder = new TextEncoder()
const bytes = (text: string) => encoder.encode(text).length
/** `text` cut (by whole characters) to at most `max` UTF-8 bytes. */
function cutBytes(text: string, max: number): string {
  let used = 0
  let out = ''
  for (const ch of text) {
    used += bytes(ch)
    if (used > max) break
    out += ch
  }
  return out
}

/**
 * Redraws the page from `header()` and `feed` when schedule() is called; writes are debounced and skipped if unchanged.
 *
 * The rows are the messages newest first (a message reads top to bottom). The live page shows the first VIEW rows. A swipe
 * "older" at its end opens a history page: as many rows as one write holds, scrolled by the firmware itself. When the
 * reader hits the bottom (or the top) of a history page the next (previous) page is written, overlapping by a few rows.
 * While a history page is open new messages are not written (that would throw the reader to the top): the header
 * counts them, and the page is rewritten when the reader comes back.
 */
export function createDisplay(bridge: EvenAppBridge, header: () => string, feed: readonly RelayMsg[]) {
  let renderTimer: number | null = null
  const lastText = { body: '', head: '' }
  let top = -1 // index in the rows of the first row of the open history page; -1 = the live page
  let pageDirty = false // the body must be written although a history page is open (a page flip)
  let pending = 0 // messages that came while a history page was open
  let lastNewest: RelayMsg | undefined // the newest message at the last redraw: the history position is kept relative to it
  let limit = BODY_BYTES
  let writeDone = 0
  let flipAt = 0

  const rows = () => feed.slice().reverse().flatMap(rowsOf)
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
    const refused = () => {
      // One write may be refused when the limit is lower than we think: halve the budget and try again
      if (which === 'body' && bytes(content) > 300 && limit > 300) {
        limit = Math.max(300, limit >> 1)
        console.warn('glasses refused', bytes(content), 'bytes, limit is now', limit)
        pageDirty = true
        schedule(200)
      }
    }
    queued(() =>
      bridge.textContainerUpgrade(
        new TextContainerUpgrade(
          which === 'body' ? { containerID: 1, containerName: 'transcript', content } : { containerID: 2, containerName: 'head', content },
        ),
      ),
    ).then(
      ok => {
        if (!ok) return refused()
        lastText[which] = content
        if (which === 'body') writeDone = performance.now()
      },
      refused, // the error is already logged by queued()
    )
  }

  function schedule(delay = 120) {
    if (renderTimer !== null) return
    renderTimer = window.setTimeout(() => {
      renderTimer = null
      const all = rows()
      if (top >= 0) {
        // A new message pushes everything older down by its rows: keep the page where the reader left it.
        const at = lastNewest ? feed.lastIndexOf(lastNewest) : -1
        if (at < 0 || all.length === 0) {
          top = -1 // the feed was replaced
          pending = 0
        } else {
          for (let j = at + 1; j < feed.length; j++, pending++) top += rowsOf(feed[j]).length
          top = Math.min(top, all.length - 1)
        }
      }
      lastNewest = feed[feed.length - 1]
      if (top < 0) {
        write('head', header())
        write('body', all.slice(0, VIEW).join('\n') || ' ')
      } else {
        write('head', `${header()} · -${top}${pending ? ` · +${pending}` : ''}`)
        if (pageDirty) write('body', all.slice(top, pageEnd(all, top)).join('\n'))
      }
      pageDirty = false
    }, delay) // debounce display writes — BLE render queue is slow
  }

  return {
    schedule,
    /**
     * The reader hit the edge of the text and the glasses sent a swipe event: `older` (going down the rows) or
     * `newer`. On the live page every swipe is such an event, there is nothing to scroll there.
     */
    edge(dir: 'older' | 'newer') {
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
        const t = top - (VIEW - OVERLAP)
        top = t > 0 ? t : -1
        if (top < 0) pending = 0
      }
      flipAt = now
      pageDirty = true
      schedule(40) // a swipe should answer quickly
    },
    /** The page was rebuilt (empty): forget what is on it and draw everything again from the live page. */
    redraw() {
      lastText.body = ''
      lastText.head = ''
      top = -1
      pending = 0
      schedule()
    },
    /** Back to the live page (a new recording starts). */
    follow() {
      top = -1
      pending = 0
      schedule()
    },
  }
}
