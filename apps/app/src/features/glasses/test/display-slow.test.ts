// Run: bun run test from the repo root. The display with a slow glasses link.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})

const { createDisplay } = await import('../lib/display')
const { framed } = await import('@/features/status/model/status')
type HeaderView = import('@/features/status/model/status').HeaderView

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
/** The header as glassesHeader() builds it, around a fixed status text (and battery corner). */
const header =
  (text: () => string, corner = '') =>
  (view: HeaderView) => ({ ...framed(text(), corner, view), wakeIn: 0 })
// Virtual time: both the slow link below and the waits in the tests run on the fake clock.
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
/** An empty feed (messages/lib/messages.ts: the list, its generation, the messages added in it). */
const EMPTY = { list: [], generation: 0, added: 0 }

test('a header that goes A -> B -> A while writes are slow ends on A', async () => {
  const heads: string[] = []
  const bridge: any = {
    textContainerUpgrade: async (c: any) => {
      await sleep(150)

      if (c.containerID === 2) {
        heads.push(c.content)
      }

      return true
    },
  }
  let head = 'A'
  const d = createDisplay(
    bridge,
    header(() => head),
    EMPTY,
  )
  d.schedule()
  await sleep(200) // A is in flight
  head = 'B'
  d.schedule()
  await sleep(200) // B is queued
  head = 'A'
  d.schedule()
  await sleep(900)
  ok(heads.at(-1) === 'A', `header ends on A (${heads.join('>')})`)
})

test('a failed write is retried', async () => {
  let calls = 0
  const heads: string[] = []
  const bridge: any = {
    textContainerUpgrade: async (c: any) => {
      if (c.containerID !== 2) {
        return true
      }

      if (++calls === 1) {
        throw new Error('bridge call timed out')
      }

      heads.push(c.content)

      return true
    },
  }
  const d = createDisplay(
    bridge,
    header(() => 'X'),
    EMPTY,
  )
  d.schedule()
  await sleep(800)
  ok(heads.at(-1) === 'X', 'a failed header write is retried')
})
