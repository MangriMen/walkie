// The glasses display: one full-screen text container with a header line and the newest messages,
// and the queue every bridge call goes through.
import {
  type EvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  RebuildPageContainer,
} from '@evenrealities/even_hub_sdk'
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

// Glasses show a header line plus the newest messages that fit ~ROWS rows.
const ROWS = 8
const COLS = 40 // rough chars per row at the default font

function render(header: string, feed: readonly RelayMsg[]): string {
  const lines: string[] = []
  let rows = 1
  for (let i = feed.length - 1; i >= 0; i--) {
    const name = feed[i].name.replace(/\s+/g, ' ').slice(0, 10)
    const text = feed[i].text.slice(-COLS * 3) // keep the tail of very long messages
    const line = `${name}: ${text}`
    const n = Math.ceil(line.length / COLS)
    if (rows + n > ROWS) break
    lines.unshift(line)
    rows += n
  }
  return [header, ...lines].join('\n')
}

/** Redraws the page from `header()` and `feed` when schedule() is called; writes are debounced and skipped if unchanged. */
export function createDisplay(bridge: EvenAppBridge, header: () => string, feed: readonly RelayMsg[]) {
  let lastRender = ''
  let renderTimer: number | null = null
  return {
    schedule() {
      if (renderTimer !== null) return
      renderTimer = window.setTimeout(() => {
        renderTimer = null
        const content = render(header(), feed)
        if (content === lastRender) return
        // remembered only once the glasses took it, so a failed write is retried by the next schedule()
        queued(() =>
          bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'transcript', content })),
        ).then(
          ok => {
            if (ok) lastRender = content
          },
          () => {}, // already logged by queued()
        )
      }, 120) // debounce display writes — BLE render queue is slow
    },
  }
}
