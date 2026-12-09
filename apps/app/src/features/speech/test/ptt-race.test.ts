// Run: bun run test from the repo root. A transcript that was cancelled or whose room was left is never sent.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { createPtt } = await import('../lib/ptt')
const { setLangPref } = await import('@/shared/i18n/i18n')
setLangPref('en')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
// Virtual time: the waits below are the recording lengths and tail timers the code looks at, not real delays.
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** The number of the last recording begun: the recognizer gives it back with the text. */
let utt = 0

function rig() {
  const log = { ended: 0, cancelled: 0, said: [] as string[] }
  const ptt = createPtt({
    mic() {},
    recognizer: () =>
      ({
        begin: (n: number) => void (utt = n),
        end: () => log.ended++,
        cancel: () => log.cancelled++,
        sendPcm() {},
        close() {},
      }) as never,
    outbox: () => ({ say: text => (log.said.push(text), true) }),
    changed() {},
  })

  return { ptt, log }
}

async function recordAndStop(ptt: ReturnType<typeof rig>['ptt']) {
  ptt.toggle(true)
  await sleep(1300) // longer than the minimum recording
  ptt.toggle(true)
}

test('leaving the room while the transcript is being made: the late answer goes nowhere', async () => {
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ok(ptt.phase === 'stt', 'waiting for the transcript')
  ptt.leave()
  ok(log.cancelled === 1, 'leave tells the recognizer to drop the transcript')
  ptt.onText('hello from the old room', utt)
  ok(log.said.length === 0, 'a late answer after leave is not sent')
})

test('cancel during transcription: the recognizer is told, and the tail timer does not end the utterance', async () => {
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ptt.cancel()
  await sleep(400)

  ok(
    ptt.phase === 'idle' && log.cancelled === 1 && log.ended === 0,
    'cancel in stt: recognizer cancelled, end() never called',
  )

  ptt.onText('cancelled text', utt)
  ok(log.said.length === 0, 'a cancelled transcript is not sent')
})

test('cancel right after the stop tap, then a new recording: the old tail timer must not consume the new one', async () => {
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ptt.cancel()
  ptt.toggle(true)
  await sleep(400)
  ok(ptt.phase === 'rec' && log.ended === 0, 'a fast re-tap after cancel starts a clean recording')
  ptt.leave()
})

test('the normal path still sends', async () => {
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ptt.onText('hello there', utt)
  ok(log.said.join() === 'hello there' && ptt.phase === 'idle', 'a normal answer is sent')
})
