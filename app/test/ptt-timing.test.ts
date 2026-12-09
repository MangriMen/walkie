// How long push-to-talk waits for the recognizer, with fake timers (no real waiting). Run: bun run test from the repo root.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { createPtt } = await import('../src/features/speech/lib/ptt')
const { setLangPref } = await import('../src/shared/i18n/i18n')
setLangPref('en')

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** The number of the last recording begun: the recognizer gives it back with the text. */
let utt = 0

function rig() {
  const said: string[] = []
  const notes: string[] = []
  const ptt = createPtt({
    mic() {},
    recognizer: () =>
      ({
        begin: (n: number) => void (utt = n),
        end() {},
        cancel() {},
        sendPcm() {},
        close() {},
      }) as never,
    outbox: () => ({ say: text => (said.push(text), true) }),
    changed: (_, note) => void notes.push(note ?? ''),
  })

  return { ptt, said, notes }
}

/** A recording of `seconds`, stopped with the second tap. */
function record(ptt: ReturnType<typeof rig>['ptt'], seconds: number) {
  ptt.toggle(true)
  vi.advanceTimersByTime(seconds * 1000)
  ptt.toggle(true)
}

test('a short recording: the watchdog is the old 20 s', () => {
  const { ptt, notes } = rig()
  record(ptt, 5)
  vi.advanceTimersByTime(19_000)
  expect(ptt.phase, 'still waiting at 19 s').toBe('stt')
  vi.advanceTimersByTime(2_000)
  expect(ptt.phase).toBe('idle')
  expect(notes.at(-1)).toBe('no result, try again')
})

test('a long recording waits longer: two times its length', () => {
  const { ptt, notes } = rig()
  record(ptt, 100)
  vi.advanceTimersByTime(150_000)
  expect(ptt.phase, 'a slow model, still working after 150 s').toBe('stt')
  vi.advanceTimersByTime(60_000)
  expect(ptt.phase, 'gave up after 2 x 100 s').toBe('idle')
  expect(notes.at(-1)).toBe('no result, try again')
})

test('an answer after the watchdog is still sent, and the header says so', () => {
  const { ptt, said, notes } = rig()
  record(ptt, 5)
  vi.advanceTimersByTime(21_000)
  expect(ptt.phase).toBe('idle')
  ptt.onText('hello late', utt)
  expect(said).toEqual(['hello late'])
  expect(notes.at(-1)).toBe('sent (the recognizer was slow)')
})

test('a late answer does not touch a newer recording', () => {
  const { ptt, said, notes } = rig()
  record(ptt, 5)
  vi.advanceTimersByTime(21_000)
  const late = utt
  ptt.toggle(true) // a new recording has started
  const before = notes.length
  ptt.onText('hello late', late)
  expect(said).toEqual(['hello late'])
  expect(ptt.phase).toBe('rec')
  expect(notes.length, 'no note while recording').toBe(before)
})
