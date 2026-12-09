// Run: bun run test from the repo root. Push-to-talk filters (accidental taps, noise words) and the language / clock choice.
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
const { t, tr, lang, setLangPref, setClockPref, clockText } = await import('@/shared/i18n/i18n')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
// Virtual time: the waits below are the recording lengths the filters look at, not real delays.
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

setLangPref('en')

/** The number of the last recording begun: the recognizer gives it back with the text. */
let utt = 0

function rig() {
  const log = {
    began: 0,
    ended: 0,
    cancelled: 0,
    said: [] as string[],
    notes: [] as string[],
    mic: [] as boolean[],
  }
  const ptt = createPtt({
    mic: on => log.mic.push(on),
    recognizer: () =>
      ({
        begin: (n: number) => ((utt = n), log.began++),
        end: () => log.ended++,
        cancel: () => log.cancelled++,
        sendPcm() {},
        close() {},
      }) as never,
    outbox: () => ({ say: text => (log.said.push(text), true) }),
    changed: (_phase, note) => log.notes.push(note ?? ''),
  })

  return { ptt, log }
}

test('a tap pair closer than the minimum is dropped without recognizing anything', async () => {
  const { ptt, log } = rig()
  ptt.toggle(true)
  await sleep(200)
  ptt.toggle(true)
  await sleep(400)

  ok(
    ptt.phase === 'idle' && log.cancelled === 1 && log.ended === 0,
    'a 0.2 s recording is cancelled, the recognizer is never asked',
  )

  ok(
    log.notes.at(-1) === t('tooShort') && log.mic.join() === 'true,false',
    'the header says it was too short and the mic was switched off',
  )
})

test('a real recording is recognized and sent', async () => {
  const { ptt, log } = rig()
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  await sleep(400)

  ok(
    log.ended === 1 && log.cancelled === 0 && ptt.phase === 'stt',
    'a 1.3 s recording goes to the recognizer',
  )

  ptt.onText('Привет, как дела?', utt)
  ok(log.said.join() === 'Привет, как дела?' && ptt.phase === 'idle', 'its transcript is sent')
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ptt.onText('с', utt)

  ok(
    log.said.length === 1 && log.notes.at(-1) === t('nothingHeard'),
    'a one-letter transcript is not sent',
  )

  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ptt.onText('...', utt)
  ok(log.said.length === 1, 'a transcript of punctuation only is not sent')
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ptt.onText('Да.', utt)
  ok(log.said.at(-1) === 'Да.', 'a short real word is still sent')

  for (const word of ['5', '你']) {
    ptt.toggle(true)
    await sleep(1300)
    ptt.toggle(true)
    ptt.onText(word, utt)

    ok(
      log.said.at(-1) === word,
      `a single digit or CJK character (${word}) is a real answer and is sent`,
    )
  }
})

test('cancel from the glasses menu', async () => {
  const { ptt, log } = rig()
  ptt.toggle(true)
  await sleep(1300)
  ptt.cancel()

  ok(
    ptt.phase === 'idle' &&
      log.cancelled === 1 &&
      log.mic.join() === 'true,false' &&
      log.notes.at(-1) === t('recCancelled'),
    'cancel during a recording: mic off, nothing recognized',
  )

  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ok(ptt.phase === 'stt', 'a new recording works after a cancel')
  ptt.cancel()
  ptt.onText('Привет', utt)

  ok(
    ptt.phase === 'idle' && log.said.length === 0,
    'cancel while transcribing: the answer is dropped',
  )

  ptt.cancel()
  ok(ptt.phase === 'idle', 'cancel with nothing to cancel does nothing')
})

test('glasses menu labels fit 32 bytes', () => {
  for (const l of ['en', 'ru'] as const) {
    setLangPref(l)

    for (const k of ['menuLive', 'menuCancel'] as const) {
      ok(
        new TextEncoder().encode(t(k)).length <= 32,
        `menu label ${k} (${l}) is ${new TextEncoder().encode(t(k)).length} bytes`,
      )
    }
  }

  setLangPref('en')
})

test('language and clock', async () => {
  setLangPref('ru')
  ok(lang() === 'ru' && t('leaveRoom') === 'Выйти из комнаты', 'Russian is picked')
  ok(t('check', { code: '71WY' }) === 'код 71WY', 'placeholders are filled')

  ok(
    tr('room is full') === 'комната заполнена' && tr('something new') === 'something new',
    'known server messages are translated, unknown ones pass through',
  )

  const ts = Date.UTC(2026, 11, 7, 17, 5) / 1000
  setClockPref('24')
  ok(/^\d\d:\d\d$/.test(clockText(ts)), `24 h clock has no a.m./p.m. (${clockText(ts)})`)
  setClockPref('12')
  ok(/(AM|PM)/i.test(clockText(ts)), `12 h clock differs (${clockText(ts)})`)
  // "auto" follows the WebView's locale when it is in the interface language; the runtime's own value is not relied on
  const webview = (language: string) =>
    Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true })
  setClockPref('auto')
  setLangPref('en')
  webview('en-US')
  ok(/(AM|PM)/i.test(clockText(ts)), `auto, en-US WebView, English: 12 h (${clockText(ts)})`)
  webview('en-GB')
  ok(/^\d\d:\d\d$/.test(clockText(ts)), `auto, en-GB WebView, English: 24 h (${clockText(ts)})`)
  webview('de-DE')

  ok(
    /(AM|PM)/i.test(clockText(ts)),
    `auto, German WebView, English interface: falls back to the English default, 12 h (${clockText(ts)})`,
  )

  setLangPref('ru')
  webview('en-US')

  ok(
    /^\d\d:\d\d$/.test(clockText(ts)),
    `auto, en-US WebView, Russian interface: 24 h (${clockText(ts)})`,
  )

  webview('ru-RU')

  ok(
    /^\d\d:\d\d$/.test(clockText(ts)),
    `auto, ru-RU WebView, Russian interface: 24 h (${clockText(ts)})`,
  )
})
