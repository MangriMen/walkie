// Run: bun test/ptt-i18n.test.ts (from app/). Push-to-talk filters (accidental taps, noise words) and the language / clock choice.
const mem = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
})
const { createPtt } = await import('../src/speech/ptt')
const { t, tr, lang, setLangPref, setClockPref, clockText } = await import('../src/shared/i18n')

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

setLangPref('en')
function rig() {
  const log = { began: 0, ended: 0, cancelled: 0, said: [] as string[], notes: [] as string[], mic: [] as boolean[] }
  const ptt = createPtt({
    mic: on => log.mic.push(on),
    recognizer: () =>
      ({ begin: () => log.began++, end: () => log.ended++, cancel: () => log.cancelled++, sendPcm() {}, close() {} }) as never,
    outbox: () => ({ say: text => (log.said.push(text), true) }),
    changed: (_phase, note) => log.notes.push(note),
  })
  return { ptt, log }
}

// a tap pair closer than the minimum is dropped without recognizing anything
{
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
}

// a real recording is recognized and sent
{
  const { ptt, log } = rig()
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  await sleep(400)
  ok(log.ended === 1 && log.cancelled === 0 && ptt.phase === 'stt', 'a 1.3 s recording goes to the recognizer')
  ptt.onText('Привет, как дела?')
  ok(log.said.join() === 'Привет, как дела?' && ptt.phase === 'idle', 'its transcript is sent')
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ptt.onText('с')
  ok(log.said.length === 1 && log.notes.at(-1) === t('nothingHeard'), 'a one-letter transcript is not sent')
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ptt.onText('...')
  ok(log.said.length === 1, 'a transcript of punctuation only is not sent')
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ptt.onText('Да.')
  ok(log.said.at(-1) === 'Да.', 'a short real word is still sent')
  for (const word of ['5', '你']) {
    ptt.toggle(true)
    await sleep(1300)
    ptt.toggle(true)
    ptt.onText(word)
    ok(log.said.at(-1) === word, `a single digit or CJK character (${word}) is a real answer and is sent`)
  }
}

// cancel from the glasses menu
{
  const { ptt, log } = rig()
  ptt.toggle(true)
  await sleep(1300)
  ptt.cancel()
  ok(
    ptt.phase === 'idle' && log.cancelled === 1 && log.mic.join() === 'true,false' && log.notes.at(-1) === t('recCancelled'),
    'cancel during a recording: mic off, nothing recognized',
  )
  ptt.toggle(true)
  await sleep(1300)
  ptt.toggle(true)
  ok(ptt.phase === 'stt', 'a new recording works after a cancel')
  ptt.cancel()
  ptt.onText('Привет')
  ok(ptt.phase === 'idle' && log.said.length === 0, 'cancel while transcribing: the answer is dropped')
  ptt.cancel()
  ok(ptt.phase === 'idle', 'cancel with nothing to cancel does nothing')
}

// the glasses menu labels fit the 32 bytes the glasses allow, in both languages
for (const l of ['en', 'ru'] as const) {
  setLangPref(l)
  for (const k of ['menuLive', 'menuCancel'] as const)
    ok(new TextEncoder().encode(t(k)).length <= 32, `menu label ${k} (${l}) is ${new TextEncoder().encode(t(k)).length} bytes`)
}
setLangPref('en')

// language and clock
{
  setLangPref('ru')
  ok(lang() === 'ru' && t('leave') === 'Выйти', 'Russian is picked')
  ok(t('connected', { code: '71WY' }) === 'Подключено · код 71WY', 'placeholders are filled')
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
  ok(/^\d\d:\d\d$/.test(clockText(ts)), `auto, en-US WebView, Russian interface: 24 h (${clockText(ts)})`)
  webview('ru-RU')
  ok(/^\d\d:\d\d$/.test(clockText(ts)), `auto, ru-RU WebView, Russian interface: 24 h (${clockText(ts)})`)
}

console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
