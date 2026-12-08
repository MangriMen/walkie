// Run: bun run test from the repo root. What the glasses header says for each state.
import { expect, test, vi } from 'vitest'
const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
})
const lines: string[] = []
vi.doMock('../src/ui', () => ({
  setSpeech() {},
  setProgress() {},
  setSpeechHandler() {},
  setNotice: (s: string) => lines.push(`notice:${s}`),
  setStatus: (k: string, s: string, c = '') => lines.push(`${k}:${s}:${c}`),
}))
const { createStatus } = await import('../src/app/status')
const { state } = await import('../src/app/state')
const { setLangPref } = await import('../src/shared/i18n')
setLangPref('en')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()

test('glasses header per state', () => {
  let phase: 'idle' | 'rec' | 'stt' = 'idle'
  const status = createStatus({ phase: () => phase, redrawGlasses() {} })

  Object.assign(state, { room: '', conn: '', note: '', error: '', joinNotice: '', roomLabel: 'ABCD' })
  ok(status.header().length > 0 && !status.header().includes('#'), 'no room: the "no room" header')

  state.room = 'X'
  state.conn = 'ok'
  ok(status.header().startsWith('#ABCD'), 'connected: room label first')
  state.note = 'hello'
  ok(status.header().includes('hello'), 'the note shows when connected')
  state.conn = 'connecting'
  ok(!status.header().includes('hello'), 'the note is hidden while not connected')
  phase = 'rec'
  state.conn = 'ok'
  ok(/listening/i.test(status.header()), 'recording overrides everything')
  phase = 'stt'
  ok(/transcrib/i.test(status.header()), 'transcribing is shown')
  phase = 'idle'
  state.conn = () => 'offline, retrying'
  ok(status.header().includes('offline, retrying'), 'a message function is resolved')

  lines.length = 0
  state.error = 'boom'
  phase = 'rec'
  status.update()
  ok(lines[0]?.startsWith('listening'), 'a recording overrides an error on the phone')
  phase = 'idle'
  status.update()
  ok(lines[1] === 'error:boom:ABCD', 'an error is shown when idle')

  Object.assign(state, { error: '', conn: 'ok', members: 2 })
  lines.length = 0
  status.update()
  ok(lines[0] === 'paused::ABCD', 'connected: the dot says it, the line has only the check code')
  state.members = 1
  lines.length = 0
  status.update()
  ok(lines[0] === 'paused:only you here:ABCD', 'alone: the line says so')
  state.roomLabel = '…'
  lines.length = 0
  status.update()
  ok(lines[0] === 'paused:only you here:', 'no check code while the key is being derived')
})
