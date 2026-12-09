// Writes text into the two containers of the glasses page over BLE: skips a text that is already there, has a failed
// write drawn again (slower each time), and halves the body budget when the glasses refuse a write as too long.
import { type EvenAppBridge, TextContainerUpgrade } from '@evenrealities/even_hub_sdk'
import { pxTruncate } from '@evenrealities/pretext'

import { queued } from '@/platform/bridge'

import { BODY, HEAD } from '../model/page'
import { INNER_W, bytes, cutBytes } from '../model/rows'

// --- types ---

/** The two text containers of the page (page.ts). */
export type Container = 'body' | 'head'

export interface Writer {
  /** Writes `text` into `which` unless it is what was written last. Never rejects: a failure goes to `again`. */
  write(which: Container, text: string): Promise<void>
  /** Bytes one body write holds, as far as we know. */
  readonly limit: number
  /** When the glasses last accepted a body write (performance.now(); 0 = never). */
  readonly bodyAt: number
  /** The next write into `which` goes out even if its text is the same. */
  forget(which: Container): void
  /** The page was built again: both containers are blank, the budget starts over. */
  reset(): void
}

type Outcome = 'ok' | 'refused' | 'failed'

// --- constants ---

// Every write of the body resets its scroll to the top (checked), and one write holds about 2000 BYTES of UTF-8
// (1000 Cyrillic letters pass, 1100 do not).
const BODY_BYTES = 1950
const MIN_BODY_BYTES = 300 // a refused body halves the budget down to this, no further
const HEAD_BYTES = 300
const RETRY_MIN = 200 // ms before a failed write is drawn again; doubles up to RETRY_MAX
const RETRY_MAX = 10_000

const CONTAINER = { body: BODY, head: HEAD }

/** One write over the bridge, and what came of it. */
async function send(bridge: EvenAppBridge, which: Container, content: string): Promise<Outcome> {
  const upgrade = new TextContainerUpgrade({ ...CONTAINER[which], content })

  try {
    return (await queued(() => bridge.textContainerUpgrade(upgrade))) ? 'ok' : 'refused'
  } catch {
    return 'failed' // the error is already logged by queued(); a timeout says nothing about the size limit
  }
}

/** The text as one write may carry it: the body by the (shrinking) byte budget, the head by its width and bytes. */
function fit(which: Container, text: string, bodyLimit: number): string {
  return which === 'body'
    ? cutBytes(text, bodyLimit)
    : cutBytes(pxTruncate(text, INNER_W), HEAD_BYTES)
}

/** `again(which, delay)`: a write into `which` failed, draw the page again in `delay` ms (with the newest text). */
export function createWriter(
  bridge: EvenAppBridge,
  again: (which: Container, delay: number) => void,
): Writer {
  // What is queued, not only what is acked: A -> B -> A must not skip the last A.
  const sent: Record<Container, string> = { body: '', head: '' }
  let limit = BODY_BYTES
  let failures = 0 // writes failed in a row (reset by a success): the retry delay grows with it
  let bodyAt = 0

  async function write(which: Container, text: string) {
    const content = fit(which, text, limit)

    if (content === sent[which]) {
      return
    }

    sent[which] = content

    const outcome = await send(bridge, which, content)

    if (outcome === 'ok') {
      return accepted(which)
    }

    if (outcome === 'refused') {
      shrink(which, content)
    }

    retry(which)
  }

  function accepted(which: Container) {
    failures = 0

    if (which === 'body') {
      bodyAt = performance.now()
    }
  }

  /** One write may be refused when the limit is lower than we think: halve the budget for the next try. */
  function shrink(which: Container, content: string) {
    if (which !== 'body' || bytes(content) <= MIN_BODY_BYTES || limit <= MIN_BODY_BYTES) {
      return
    }

    limit = Math.max(MIN_BODY_BYTES, limit >> 1)
    console.warn('glasses refused', bytes(content), 'bytes, limit is now', limit)
  }

  /** Draw again, slower each time: the glasses may be gone. */
  function retry(which: Container) {
    sent[which] = '' // forces a rewrite
    again(which, Math.min(RETRY_MAX, RETRY_MIN * 2 ** failures++))
  }

  return {
    write,

    get limit() {
      return limit
    },

    get bodyAt() {
      return bodyAt
    },

    forget(which) {
      sent[which] = ''
    },

    reset() {
      sent.body = ''
      sent.head = ''
      limit = BODY_BYTES
    },
  }
}
