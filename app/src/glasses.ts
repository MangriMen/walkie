// The glasses display: one full-screen text container with a header line and the newest messages,
// and the queue every bridge call goes through.
import {
  type EvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  RebuildPageContainer,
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

/** Creates the page with `content` on it. Returns an error text if the glasses page could not be created. */
export async function createPage(bridge: EvenAppBridge, content: string): Promise<string> {
  const transcript = new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 288,
    borderWidth: 0,
    borderColor: 5,
    paddingLength: 4,
    containerID: 1,
    containerName: 'transcript',
    content,
    isEventCapture: 1,
  })
  const created = await bridge.createStartUpPageContainer(
    new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [transcript] }),
  )
  if (created === 0) return ''
  // The startup page can only be created once per app session; after a page reload (dev server HMR,
  // WebView restart) the host still holds it and rejects a second create. Rebuild instead.
  console.warn(`createStartUpPageContainer returned ${created}, rebuilding`)
  const ok = await bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: 1, textObject: [transcript] }))
  return ok ? '' : `Cannot create glasses page (create=${created}, rebuild failed)`
}

// The page is one 576x288 text container with paddingLength 4: a 568x280 text area = 10 lines of 27 px.
// We use 9 lines (243 px). On the glasses 10 lines made the firmware show its own scrollbar and scroll the
// text itself on every swipe (the content does not fit by its measure), which looked like jumps.
// Line 1 is the header, the other 8 show a window over all messages (wrapped here, by real glyph widths).
const LINES = 9
const VIEW = LINES - 1
const STEP = 4 // lines per swipe: one line took far too many swipes through a long history
// 12 px slack: our own line breaks must never be wrapped a second time by the firmware
export const INNER_W = 576 - 2 * 4 - 12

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
 * measure 0 px, so a row of them has no length limit and would blow the 2000-character write limit.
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

/** Redraws the page from `header()` and `feed` when schedule() is called; writes are debounced and skipped if unchanged. */
export function createDisplay(bridge: EvenAppBridge, header: () => string, feed: readonly RelayMsg[], smooth: () => boolean = () => false) {
  let lastRender = ''
  let renderTimer: number | null = null
  let back = 0 // how many lines the window is scrolled up from the newest (0 = follow the newest)
  let lastNewest: RelayMsg | undefined // the newest message at the last redraw: the scroll position is kept relative to it
  // Characters one write may carry. The limit is documented as 2000, but a long Cyrillic page was not accepted (it may be
  // counted in bytes), so a refused write halves this budget and tries again.
  let limit = 1900
  const send = (text: string) => {
    const content = Array.from(text).slice(0, limit).join('')
    if (content === lastRender) return
    // remembered only once the glasses took it, so a failed write is retried by the next schedule()
    const refused = () => {
      if (content.length > 300 && limit > 300) {
        limit = Math.max(300, limit >> 1)
        console.warn('glasses refused', content.length, 'characters, limit is now', limit)
        schedule(200)
      }
    }
    queued(() =>
      bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'transcript', content })),
    ).then(
      ok => {
        if (ok) lastRender = content
        else refused()
      },
      refused, // the error is already logged by queued()
    )
  }
  function schedule(delay = 120) {
      if (renderTimer !== null) return
      renderTimer = window.setTimeout(() => {
        renderTimer = null
        const all = feed.flatMap(rowsOf)
        if (smooth()) {
          // Smooth mode: the firmware scrolls the text itself, so it gets as much of the newest rows as one write holds
          // (`limit` characters) and no window of ours.
          back = 0
          lastNewest = feed[feed.length - 1]
          let used = Array.from(header()).length
          let from = all.length
          while (from > 0 && used + all[from - 1].length + 1 <= limit) used += all[--from].length + 1
          send([pxTruncate(header(), INNER_W), ...all.slice(from)].join('\n'))
          return
        }
        if (back > 0 && lastNewest) {
          // A new message must not move what is being read. Count the rows of the messages that arrived after
          // the one that was newest; messages dropped from the top of a full feed do not change the distance.
          const at = feed.lastIndexOf(lastNewest)
          if (at < 0) back = 0 // the feed was replaced
          else for (let j = at + 1; j < feed.length; j++) back += rowsOf(feed[j]).length
        }
        lastNewest = feed[feed.length - 1]
        back = Math.min(Math.max(back, 0), Math.max(0, all.length - VIEW))
        const end = all.length - back
        const head = pxTruncate(back ? `${header()} · -${back}` : header(), INNER_W)
        // 2000 characters is the glasses' limit for one write: rows are width-bound, this is only the last guard
        send([head, ...all.slice(Math.max(0, end - VIEW), end)].join('\n'))
      }, delay) // debounce display writes — BLE render queue is slow
  }
  return {
    schedule,
    /** Swipe: +1 reads older lines, -1 newer ones. */
    scroll(dir: 1 | -1) {
      back = Math.max(0, back + dir * STEP)
      schedule(40) // a swipe should answer quickly
    },
    /** Back to the newest line (a new recording starts). */
    follow() {
      back = 0
      schedule()
    },
  }
}
