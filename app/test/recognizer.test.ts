// The recognizer glue: starting the chosen model, errors that come before the page exists, a restart while
// a recording is going, a slow model that finishes after the choice changed. Run: bun run test from the repo root.
import { beforeEach, expect, test, vi } from 'vitest'
const mem = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
})
const { setLangPref } = await import('../src/shared/i18n')
setLangPref('en')

/** A fake model start: `ready` is settled by the test. */
interface Fake {
  ready: Promise<void>
  resolve(): void
  reject(e: unknown): void
  closed: boolean
  close(): void
  onError(e: unknown): void
}
const started: Fake[] = []
const speechStub: { model: { id: string; kind: string; lang: string } | null; whisperLang: string } = {
  model: null,
  whisperLang: '',
}
vi.doMock('../src/asr/localStt', () => ({
  startLocalStt(_m: unknown, _h: string, _onText: unknown, onError: (e: unknown) => void) {
    let resolve!: () => void
    let reject!: (e: unknown) => void
    const ready = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)))
    ready.catch(() => {}) // the test settles it, the app handles it
    const f: Fake = { ready, resolve, reject, closed: false, close: () => void (f.closed = true), onError }
    started.push(f)
    return f
  },
}))
vi.doMock('../src/app/speechSettings', () => ({ speech: speechStub }))
const { createRecognizer } = await import('../src/app/recognizer')
const { state, msg, pageError } = await import('../src/app/state')

const flush = () => new Promise(r => setTimeout(r, 0))
const MODEL = { id: 'm1', kind: 'transducer', lang: 'ru' }

function rig(phase: 'idle' | 'rec' | 'stt' = 'idle') {
  const calls: string[] = []
  const status = { set: (p: { note?: string }) => void calls.push(`status ${p.note ?? ''}`.trim()), update() {} }
  const ptt = {
    phase,
    leave: () => void calls.push('leave'),
    fail: () => void calls.push('fail'),
    onText() {},
  }
  const rec = createRecognizer({ status: status as never, ptt: () => ptt as never })
  return { rec, calls }
}

beforeEach(() => {
  started.length = 0
  speechStub.model = null
  state.error = ''
})

test('nothing chosen yet (first run): asks to pick a model, starts nothing', () => {
  const { rec } = rig()
  rec.start()
  expect(rec.modelState).toBe('unchosen')
  expect(msg(state.error)).toMatch(/model/i)
  expect(started).toHaveLength(0)
  expect(rec.client).toBeNull()
})

test('a chosen model is loaded once and becomes ready; the old model error is cleared', async () => {
  speechStub.model = MODEL
  state.error = 'old error'
  const { rec } = rig()
  rec.start()
  expect(started, 'the model started at creation (preloaded) and start() reuses it').toHaveLength(1)
  expect(rec.modelState).toBe('loading')
  started[0].resolve()
  await flush()
  expect(rec.modelState).toBe('ready')
  expect(state.error).toBe('')
})

test('the glasses page error is not cleared by a model becoming ready', async () => {
  speechStub.model = MODEL
  const { rec } = rig()
  state.error = pageError
  rec.start()
  started[0].resolve()
  await flush()
  expect(state.error).toBe(pageError)
})

test('a model that is not downloaded is "missing", any other failure is "failed"', async () => {
  speechStub.model = MODEL
  const a = rig()
  a.rec.start()
  started[0].reject(new Error('model m1 not downloaded'))
  await flush()
  expect(a.rec.modelState).toBe('missing')
  expect(msg(state.error)).toMatch(/download/i)

  started.length = 0
  const b = rig()
  b.rec.start()
  started[0].reject(new Error('out of memory'))
  await flush()
  expect(b.rec.modelState).toBe('failed')
  expect(msg(state.error)).toContain('out of memory')
})

test('a model that finishes loading after the choice changed is ignored', async () => {
  speechStub.model = MODEL
  const { rec } = rig()
  rec.start()
  const first = started[0]
  speechStub.model = { ...MODEL, id: 'm2' }
  rec.restart()
  expect(first.closed, 'the old client is closed').toBe(true)
  expect(started).toHaveLength(2)
  first.resolve()
  await flush()
  expect(rec.modelState, 'the old one finishing says nothing about the new one').toBe('loading')
  started[1].resolve()
  await flush()
  expect(rec.modelState).toBe('ready')
})

test('an error before the page exists is held until ready()', () => {
  speechStub.model = MODEL
  const { rec, calls } = rig()
  started[0].onError(new Error('worker failed to start'))
  expect(calls, 'nothing yet').toEqual([])
  expect(state.error).toBe('')
  rec.ready()
  expect(calls).toEqual(['fail', 'status'])
  expect(msg(state.error)).toContain('worker failed to start')
})

test('an error after the page exists stops the recording at once', () => {
  speechStub.model = MODEL
  const { rec, calls } = rig()
  rec.ready()
  started[0].onError(new Error('boom'))
  expect(calls).toEqual(['fail', 'status'])
})

test('a restart during a recording cancels it and says why; an idle restart says nothing', () => {
  speechStub.model = MODEL
  const busy = rig('rec')
  busy.rec.start()
  busy.rec.restart()
  expect(busy.calls).toContain('leave')
  expect(busy.calls.at(-1)).toBe('status recording cancelled: model changed')

  const idle = rig('idle')
  idle.rec.start()
  idle.rec.restart()
  expect(idle.calls).not.toContain('leave')
  expect(idle.calls.at(-1)).toBe('status')
})

test('choosing nothing after a model closes the preloaded client', () => {
  speechStub.model = MODEL
  const { rec } = rig()
  const first = started[0]
  speechStub.model = null
  rec.start()
  expect(first.closed).toBe(true)
  expect(rec.modelState).toBe('unchosen')
})
