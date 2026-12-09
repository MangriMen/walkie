// Run: bun run test from the repo root. What the glasses header says for each state.
import { expect, test } from 'vitest'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
})

const { glassesHeader, phoneStatus } = await import('../src/features/status/model/status')
const { initialState, noteOf } = await import('../src/features/status/model/model')
type State = import('../src/features/status/model/model').State
type PhoneStatus = import('../src/features/status/model/status').PhoneStatus
const { setLangPref } = await import('../src/shared/i18n/i18n')
setLangPref('en')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
/** The phone status line as the ui mock used to record it. */
const fmt = (p: PhoneStatus) =>
  p.kind === 'notice' ? `notice:${p.text}` : `${p.dot}:${p.text}:${p.check}`

test('glasses header per state', () => {
  let s: State = { ...initialState(), roomLabel: 'ABCD' }
  const header = () => glassesHeader(s, Date.now()).left
  const phone = () => fmt(phoneStatus(s, Date.now()))

  ok(header().length > 0 && !header().includes('#'), 'no room: the "no room" header')

  s = { ...s, room: 'X', conn: { kind: 'ok' } }
  ok(header().startsWith('#ABCD'), 'connected: room label first')
  s = { ...s, note: noteOf('hello') }
  ok(header().includes('hello'), 'the note shows when connected')
  s = { ...s, conn: { kind: 'connecting' } }
  ok(!header().includes('hello'), 'the note is hidden while not connected')
  s = { ...s, phase: 'rec', conn: { kind: 'ok' } }
  ok(/listening/i.test(header()), 'recording overrides everything')
  s = { ...s, phase: 'stt' }
  ok(/transcrib/i.test(header()), 'transcribing is shown')

  s = {
    ...s,
    phase: 'idle',
    conn: { kind: 'error', text: () => 'offline, retrying', fatal: false },
  }

  ok(header().includes('offline, retrying'), 'a message function is resolved')

  s = { ...s, errors: { page: '', model: '', stt: 'boom' }, phase: 'rec' }
  ok(phone().startsWith('listening'), 'a recording overrides an error on the phone')
  s = { ...s, phase: 'idle' }
  ok(phone() === 'error:boom:ABCD', 'an error is shown when idle')

  s = { ...s, errors: { page: '', model: '', stt: '' }, conn: { kind: 'ok' }, members: 2 }
  ok(phone() === 'paused::ABCD', 'connected: the dot says it, the line has only the check code')
  s = { ...s, members: 1 }
  ok(phone() === 'paused:only you here:ABCD', 'alone: the line says so')
  s = { ...s, roomLabel: '…' }
  ok(phone() === 'paused:only you here:', 'no check code while the key is being derived')
})

test('a reached limit has a short header that fits, with the battery and "older" at the right', async () => {
  const { getTextWidth } = await import('@evenrealities/pretext')
  const { rightAligned, INNER_W } = await import('../src/features/glasses/model/rows')
  const today = new Date().toISOString().slice(0, 10)

  for (const lang of ['en', 'ru'] as const) {
    setLangPref(lang)

    for (const limit of ['room limit reached for today', 'daily limit for your address']) {
      const s: State = {
        ...initialState(),
        room: 'x',
        conn: { kind: 'ok' },
        roomLabel: 'ABCD',
        limit,
        limitDay: today,
      }
      const header = glassesHeader(s, Date.now()).left
      const right = lang === 'ru' ? '+100% · старые ▼' : '+100% · older ▼'
      const line = rightAligned(header, right)

      ok(
        line.endsWith(right) && getTextWidth(line) <= INNER_W,
        `${lang}: "${header}" + corner fit (${Math.round(getTextWidth(line))} px)`,
      )
    }
  }

  setLangPref('en')
})
