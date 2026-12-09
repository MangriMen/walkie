// The recognizer glue: starting the chosen model, errors that come before anyone listens, a model change while
// a recording is going (speech/lib/talk.ts), a slow model that finishes after the choice changed. Run: bun run test from the
// repo root.
import { beforeEach, expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { setLangPref } = await import('../src/shared/i18n/i18n')
setLangPref('en')

/** A fake model start: `ready` is settled by the test. */
interface Fake {
  ready: Promise<void>
  resolve(): void
  reject(e: unknown): void
  closed: boolean
  log: string[]
  begin(): void
  cancel(): void
  close(): void
  onError(e: unknown, crashed?: boolean): void
}
const started: Fake[] = []
/** The choice in the speech settings, handed to the recognizer as main.ts does. */
type Model = NonNullable<import('../src/features/speech/lib/recognizer').ModelChoice['model']>
const choice: { model: Model | null; whisperLang: string } = {
  model: null,
  whisperLang: '',
}

vi.doMock('../src/features/speech/lib/localStt', () => ({
  startLocalStt(
    _m: unknown,
    _h: string,
    _onText: unknown,
    onError: (e: unknown, crashed: boolean) => void,
  ) {
    let resolve!: () => void
    let reject!: (e: unknown) => void
    const ready = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)))
    ready.catch(() => {}) // the test settles it, the app handles it
    const log: string[] = []
    const f: Fake = {
      ready,
      resolve,
      reject,
      closed: false,
      log,
      begin: () => void log.push('begin'),
      cancel: () => void log.push('cancel'),
      close: () => void (f.closed = true),
      onError: (e, crashed = false) => onError(e, crashed),
    }
    started.push(f)

    return f
  },
}))

const { createRecognizer } = await import('../src/features/speech/lib/recognizer')
const { NOT_DOWNLOADED } = await import('../src/features/speech/api/modelStore')
const { createTalk } = await import('../src/features/speech/lib/talk')
const { initialState, msg, noteOf, topError, withError } =
  await import('../src/features/status/model/model')
const { createStore } = await import('../src/features/status/model/store')

const flush = () => new Promise(r => setTimeout(r, 0))
const MODEL: Model = { id: 'm1', kind: 'transducer', lang: 'ru' }

const pageError = () => 'glasses page error'
/** The store the rigs of a test write: a new one for each test. */
let store = createStore(initialState())
const error = () => msg(topError(store.get()))

/** Every store write from now on, with the header note after it. */
function storeWrites(): string[] {
  const calls: string[] = []
  store.subscribe(s => void calls.push(`store ${s.note.text}`.trim()))

  return calls
}

/** The recognizer alone; `listening`: a listener that logs a failure is bound (as speech/lib/talk.ts binds the push-to-talk). */
function rig(listening = true) {
  const rec = createRecognizer({ store, choice })
  const calls = storeWrites() // after the creation: its own writes are not counted

  if (listening) {
    rec.listen({ text() {}, fail: () => void calls.push('fail') })
  }

  return { rec, calls }
}

/** The recognizer with the real push-to-talk, bound as main.ts binds them. */
function talking() {
  const rec = createRecognizer({ store, choice })
  const mic: boolean[] = []
  const talk = createTalk({ store, recognizer: rec, mic: on => void mic.push(on) })

  return { rec, talk, mic, calls: storeWrites() }
}

beforeEach(() => {
  started.length = 0
  choice.model = null
  store = createStore(initialState())
})

test('nothing chosen yet (first run): asks to pick a model, starts nothing', () => {
  const { rec } = rig()
  expect(rec.modelState).toBe('unchosen')
  expect(error()).toMatch(/model/i)
  expect(started).toHaveLength(0)
  expect(rec.client).toBeNull()
})

test('a chosen model is loaded once, at creation, and becomes ready; the old model error is cleared', async () => {
  choice.model = MODEL
  store.set(withError(store.get(), 'model', 'old model error'))
  store.set(withError(store.get(), 'stt', 'old STT error'))
  const { rec } = rig()
  expect(started, 'the model starts at creation, before the bridge connects').toHaveLength(1)
  expect(rec.client).toBe(started[0])
  expect(rec.modelState).toBe('loading')
  started[0].resolve()
  await flush()
  expect(rec.modelState).toBe('ready')
  expect(error()).toBe('')
})

test('the glasses page error is not cleared by a model becoming ready', async () => {
  choice.model = MODEL
  rig()
  store.set(withError(store.get(), 'page', pageError))
  started[0].resolve()
  await flush()
  expect(store.get().errors.page).toBe(pageError)
})

test('a model that is not downloaded is "missing", any other failure is "failed"', async () => {
  choice.model = MODEL
  const a = rig()
  started[0].reject(new Error(NOT_DOWNLOADED)) // what the worker (speech/lib/worker.ts) says
  await flush()
  expect(a.rec.modelState).toBe('missing')
  expect(error()).toMatch(/download/i)

  started.length = 0
  const b = rig()
  started[0].reject(new Error('out of memory'))
  await flush()
  expect(b.rec.modelState).toBe('failed')
  expect(error()).toContain('out of memory')
})

test('a model that finishes loading after the choice changed is ignored', async () => {
  choice.model = MODEL
  const { rec } = rig()
  const first = started[0]
  choice.model = { ...MODEL, id: 'm2' }
  rec.start()
  expect(first.closed, 'the old client is closed').toBe(true)
  expect(started).toHaveLength(2)
  first.resolve()
  await flush()
  expect(rec.modelState, 'the old one finishing says nothing about the new one').toBe('loading')
  started[1].resolve()
  await flush()
  expect(rec.modelState).toBe('ready')
})

test('a model that fails after the choice changed is ignored', async () => {
  choice.model = MODEL
  const { rec } = rig()
  const first = started[0]
  choice.model = { ...MODEL, id: 'm2' }
  rec.start()
  first.reject(new Error('out of memory'))
  await flush()
  expect(rec.modelState).toBe('loading')
  expect(error()).toBe('')
})

test('a loading that ends after close() reports nothing', async () => {
  choice.model = MODEL
  const { rec, calls } = rig()
  rec.close()
  expect(started[0].closed).toBe(true)
  started[0].resolve()
  await flush()
  expect(rec.modelState).toBe('loading')
  expect(calls).toEqual([])
})

test('an error before anyone listens (the worker failed before the page exists) goes to the store at once', () => {
  choice.model = MODEL
  const { rec, calls } = rig(false)
  started[0].onError(new Error('worker failed to start'))
  expect(calls).toEqual(['store'])
  expect(error()).toContain('worker failed to start')
  rec.listen({ text() {}, fail: () => void calls.push('fail') })
  expect(calls, 'a listener bound later is not failed for it').toEqual(['store'])
})

test('an error with a listener fails it first, then the store has the error', () => {
  choice.model = MODEL
  const { calls } = rig()
  started[0].onError(new Error('boom'))
  expect(calls).toEqual(['fail', 'store'])
  expect(error()).toContain('boom')
})

// Was a bug: a worker that died after loading left the model 'ready' with a dead client, so every later tap recorded
// into the void and ended with the watchdog; the tap only loads the model again when it is 'failed'.
test('the worker dying after the model is ready: the model is "failed" (the next tap loads it again)', async () => {
  choice.model = MODEL
  const { rec, calls } = rig()
  started[0].resolve()
  await flush()
  calls.length = 0
  started[0].onError(new Error('worker died'), true)
  expect(rec.modelState).toBe('failed')

  expect(calls, 'the push-to-talk is failed first, then the STT and the model errors').toEqual([
    'fail',
    'store',
    'store',
  ])

  expect(error()).toContain('worker died')
  rec.start()
  expect(started[0].closed, 'the dead client is closed').toBe(true)
  started[1].resolve()
  await flush()
  expect(rec.modelState).toBe('ready')
})

test('a recognition error (the worker lives on) keeps the model ready', async () => {
  choice.model = MODEL
  const { rec } = rig()
  started[0].resolve()
  await flush()
  started[0].onError(new Error('decoder error'), false)
  expect(rec.modelState).toBe('ready')
  expect(error()).toContain('decoder error')
})

test('a crash of a replaced model says nothing about the one in use', async () => {
  choice.model = MODEL
  const { rec } = rig()
  const first = started[0]
  rec.start()
  started[1].resolve()
  await flush()
  first.onError(new Error('old worker died'), true)
  expect(rec.modelState).toBe('ready')
})

test('a model change during a recording cancels it and says why; an idle change says nothing', () => {
  choice.model = MODEL
  const busy = talking()
  busy.talk.ptt.toggle(true)
  busy.talk.restartRecognizer()
  expect(busy.talk.ptt.phase).toBe('idle')
  expect(busy.mic).toEqual([true, false])

  expect(started[0].log, 'the utterance is cancelled on the old model before it is closed').toEqual(
    ['begin', 'cancel'],
  )

  expect(started[0].closed).toBe(true)
  expect(busy.calls.at(-1)).toBe('store recording cancelled: model changed')

  store.set({ note: noteOf('') })
  const idle = talking()
  idle.talk.restartRecognizer()
  expect(idle.mic).toEqual([])
  expect(idle.calls.at(-1)).toBe('store')
  expect(store.get().note.text).toBe('')
})

test('choosing nothing after a model closes the loading client', () => {
  choice.model = MODEL
  const { rec } = rig()
  const first = started[0]
  choice.model = null
  rec.start()
  expect(first.closed).toBe(true)
  expect(rec.modelState).toBe('unchosen')
  expect(rec.client).toBeNull()
})
