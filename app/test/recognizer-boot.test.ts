// The recognizer together with the real push-to-talk (bound by speech/lib/talk.ts), the real store, the real redraw and the
// real status texts, built in the order main.ts uses: the store and the recognizer first, so the model loads while the
// bridge connects; the push-to-talk once the bridge is there (boot()). The speech model is a fake whose loading the
// test settles. (The recognizer glue alone: recognizer.test.ts.) Run: bun run test from the repo root.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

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

interface Fake {
  model: string
  log: string[]
  ready: Promise<void>
  resolve(): void
  reject(e: unknown): void
  closed: boolean
  /** The text of the last utterance begun (with the number begin() was given). */
  onText(text: string): void
  onError(e: unknown): void
  begin(utt: number): void
  end(): void
  cancel(): void
  sendPcm(): void
  close(): void
}
const started: Fake[] = []

vi.doMock('../src/features/speech/lib/localStt', () => ({
  startLocalStt(
    m: { id: string },
    _hint: string,
    onText: (t: string, utt: number) => void,
    onError: (e: unknown, crashed: boolean) => void,
  ) {
    let resolve!: () => void
    let reject!: (e: unknown) => void
    const ready = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)))
    ready.catch(() => {})
    const log: string[] = []
    let utt = 0
    const f: Fake = {
      model: m.id,
      log,
      ready,
      resolve,
      reject,
      closed: false,
      onText: text => onText(text, utt),
      onError: e => onError(e, false),
      begin: n => void ((utt = n), log.push('begin')),
      end: () => void log.push('end'),
      cancel: () => void log.push('cancel'),
      sendPcm() {},
      close: () => void (f.closed = true),
    }
    started.push(f)

    return f
  },
}))

type Model = NonNullable<import('../src/features/speech/lib/recognizer').ModelChoice['model']>
/** The choice in the speech settings, handed to the recognizer as main.ts does. */
const speech: { model: Model | null; whisperLang: string } = { model: null, whisperLang: '' }
const { createRecognizer } = await import('../src/features/speech/lib/recognizer')
const { NOT_DOWNLOADED } = await import('../src/features/speech/api/modelStore')
const { connectRedraw } = await import('../src/app/redraw')
const { createTalk } = await import('../src/features/speech/lib/talk')
const { glassesHeader, phoneStatus } = await import('../src/features/status/model/status')
const { initialState, msg, noteOf, topError, withError } =
  await import('../src/features/status/model/model')
const { createStore } = await import('../src/features/status/model/store')
type State = import('../src/features/status/model/model').State
type PhoneStatus = import('../src/features/status/model/status').PhoneStatus
type Ptt = import('../src/features/speech/lib/ptt').Ptt
const { setLangPref, t } = await import('../src/shared/i18n/i18n')
setLangPref('en')

const RU: Model = { id: 'm1', kind: 'transducer', lang: 'ru' }
const EN: Model = { id: 'm2', kind: 'transducer', lang: 'en' }
const flush = () => vi.advanceTimersByTimeAsync(0)
const silent = vi.spyOn(console, 'error').mockImplementation(() => {})

const pageError = () => t('pageError')
const fmt = (p: PhoneStatus) =>
  p.kind === 'notice' ? `notice:${p.text}` : `${p.dot}:${p.text}:${p.check}`

/**
 * The parts in main.ts order: the store and the recognizer at once (the model starts loading); boot() is what main.ts
 * does once the bridge is there: the push-to-talk bound to the recognizer, sending to the room.
 */
function parts() {
  const said: string[] = []
  const mic: boolean[] = []
  const store = createStore<State>({
    ...initialState(),
    room: 'X',
    roomLabel: 'ABCD',
    conn: { kind: 'ok' },
    members: 2,
  })
  const rec = createRecognizer({ store, choice: speech })

  function boot() {
    const ctl = createTalk({ store, recognizer: rec, mic: on => void mic.push(on) })
    ctl.sendTo({ say: text => (said.push(text), true) })

    return ctl
  }

  /** The phone status line and the glasses header as drawn now. */
  const line = () => fmt(phoneStatus(store.get(), Date.now()))
  const header = () => glassesHeader(store.get(), Date.now()).left

  return { rec, store, boot, line, header, said, mic }
}

/** The parts, booted. */
function rig() {
  const p = parts()
  const ctl = p.boot()

  return { ...p, ctl, ptt: ctl.ptt }
}

/** A recording of 1 s, stopped. */
function talk(ptt: Ptt) {
  ptt.toggle(true)
  vi.advanceTimersByTime(1000)
  ptt.toggle(true)
  vi.advanceTimersByTime(250)
}

beforeEach(() => {
  vi.useFakeTimers()
  started.length = 0
  speech.model = null
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  silent.mockClear()
})

describe('cold start', () => {
  test('with a chosen model: it starts loading at creation, once; when ready the header offers to talk and its text is sent', async () => {
    speech.model = RU
    const { rec, boot, line, header, said } = parts()
    expect(started, 'loading before the bridge and the page exist').toHaveLength(1)
    expect(rec.modelState).toBe('loading')
    const { ptt } = boot()
    expect(started, 'binding the push-to-talk does not load the model again').toHaveLength(1)
    started[0].resolve()
    await flush()
    expect(rec.modelState).toBe('ready')
    expect(rec.client).toBe(started[0])
    expect(header()).toBe(`#ABCD RU · ${t('tapToTalk')}`)
    expect(line()).toBe('paused::ABCD')
    talk(ptt)
    expect(started[0].log).toEqual(['begin', 'end'])
    started[0].onText('привет')
    expect(said).toEqual(['привет'])
    expect(ptt.phase).toBe('idle')
  })

  test('without a model: nothing loads, the phone asks to choose one; choosing one loads it and the request goes away', async () => {
    const { rec, ctl, line, header } = rig()
    expect(started).toHaveLength(0)
    expect(rec.modelState).toBe('unchosen')
    expect(line()).toBe(`error:${t('pickModel', { chip: t('chooseChip') })}:ABCD`)
    expect(header()).toBe(`#ABCD ${t('pickOnPhone')}`)
    speech.model = RU
    ctl.restartRecognizer()
    expect(started).toHaveLength(1)
    started[0].resolve()
    await flush()
    expect(rec.modelState).toBe('ready')
    expect(line()).toBe('paused::ABCD')
  })

  test('the chosen model was deleted from the phone: "download it" until it is fetched again', async () => {
    speech.model = RU
    const { rec, ctl, line } = rig()
    started[0].resolve()
    await flush()
    ctl.restartRecognizer() // the files were removed: speechSettings restarts the recognizer
    expect(started[0].closed).toBe(true)
    started[1].reject(new Error(NOT_DOWNLOADED))
    await flush()
    expect(rec.modelState).toBe('missing')
    expect(line()).toBe(`error:${t('downloadModel', { chip: 'RU' })}:ABCD`)
    ctl.restartRecognizer() // downloaded again
    started[2].resolve()
    await flush()
    expect(rec.modelState).toBe('ready')
    expect(line()).toBe('paused::ABCD')
  })

  test('a worker error before the page exists is not lost: it is in the store at once, and drawn once the redraw follows it', () => {
    speech.model = RU
    const { store, boot, line } = parts()
    const shown = `error:${t('sttError', { err: 'worker failed to start' })}:ABCD`
    started[0].onError(new Error('worker failed to start'))
    expect(msg(topError(store.get()))).toBe(t('sttError', { err: 'worker failed to start' }))
    const { ptt } = boot()
    expect(ptt.phase).toBe('idle')
    const drawn: string[] = [] // the status as the store words it at each redraw asked for
    connectRedraw(store, { glasses: () => void drawn.push(line()) }) // as main.ts, after the page
    expect(drawn, 'the first draw shows it').toEqual([shown])
    expect(line()).toBe(shown)
  })
})

describe('while talking', () => {
  test('an STT error during a recording: mic off, idle, the error on the phone until the next recording', () => {
    speech.model = RU
    const { ptt, store, line, mic } = rig()
    ptt.toggle(true)
    started[0].onError(new Error('decoder crashed'))
    expect(ptt.phase).toBe('idle')
    expect(mic).toEqual([true, false])
    expect(line()).toBe(`error:${t('sttError', { err: 'decoder crashed' })}:ABCD`)
    ptt.toggle(true)
    expect(msg(topError(store.get()))).toBe('')
  })

  test('changing the model during a recording: mic off, the old utterance is cancelled and its late text is not sent', async () => {
    speech.model = RU
    const { ctl, ptt, header, said, mic } = rig()
    started[0].resolve()
    await flush()
    ptt.toggle(true)
    vi.advanceTimersByTime(1000)
    speech.model = EN
    ctl.restartRecognizer()
    expect(ptt.phase).toBe('idle')
    expect(mic).toEqual([true, false])
    expect(started[0].log).toEqual(['begin', 'cancel'])
    expect(started[0].closed).toBe(true)
    expect(header()).toContain(t('recCancelledModel'))
    started[0].onText('from the old model')
    expect(said).toEqual([])
    started[1].resolve()
    await flush()
    ptt.toggle(true)
    expect(started[1].log, 'the next tap records with the new model').toEqual(['begin'])
  })

  test('changing the model while transcribing: the transcript in the making is dropped', async () => {
    speech.model = RU
    const { ctl, ptt, said } = rig()
    started[0].resolve()
    await flush()
    talk(ptt)
    expect(ptt.phase).toBe('stt')
    speech.model = EN
    ctl.restartRecognizer()
    expect(ptt.phase).toBe('idle')
    expect(started[0].log).toEqual(['begin', 'end', 'cancel'])
    started[0].onText('from the old model')
    expect(said).toEqual([])
  })
})

describe('the header note', () => {
  // Was a bug: recognizer.ts called status.set({}) to redraw, and set() cleared the header note it was not given, so a
  // note somebody else had just set (here: a message not delivered) was gone.
  test('a model becoming ready keeps the note somebody else set', async () => {
    speech.model = RU
    const { store, header } = rig()
    store.set({ note: noteOf(t('notDelivered')) })
    expect(header()).toContain(t('notDelivered'))
    started[0].resolve()
    await flush()
    expect(header()).toContain(t('notDelivered'))
  })

  // Was a bug: the same status.set({}) in the STT error handler.
  test('an STT error keeps the note somebody else set', () => {
    speech.model = RU
    const { store, header } = rig()
    store.set({ note: noteOf(t('notDelivered')) })
    started[0].onError(new Error('decoder crashed'))
    expect(header()).toContain(t('notDelivered'))
  })
})

describe('which error the phone shows: the glasses page first, then the model, then recognition', () => {
  // Was a gap: state.error was one slot and the last writer won; only a model becoming ready spared the page error. Now
  // every source has its own slot (status/model/model.ts Errors) and the phone shows the first by priority.
  test('a model that fails to load does not hide the glasses page error', async () => {
    speech.model = RU
    const { store, line } = rig()
    store.set(withError(store.get(), 'page', pageError))
    started[0].reject(new Error('out of memory'))
    await flush()
    expect(line()).toBe(`error:${t('pageError')}:ABCD`)
  })

  test('an STT error does not hide the glasses page error', () => {
    speech.model = RU
    const { store, line } = rig()
    store.set(withError(store.get(), 'page', pageError))
    started[0].onError(new Error('decoder crashed'))
    expect(line()).toBe(`error:${t('pageError')}:ABCD`)
  })

  test('the page error stays when a model becomes ready; the model and STT errors are cleared', async () => {
    speech.model = RU
    const { store, line } = rig()
    store.set(withError(store.get(), 'page', pageError))
    started[0].onError(new Error('decoder crashed'))
    started[0].resolve()
    await flush()
    expect(line()).toBe(`error:${t('pageError')}:ABCD`)
    expect(store.get().errors.stt).toBe('')
  })

  test('the model comes before recognition, whichever came last', async () => {
    speech.model = RU
    const a = rig()
    started[0].onError(new Error('decoder crashed'))
    started[0].reject(new Error('out of memory'))
    await flush()

    expect(a.line(), 'the model failed after an STT error').toBe(
      `error:${t('modelFailed', { err: 'out of memory' })}:ABCD`,
    )

    const b = rig()
    started[1].reject(new Error('out of memory'))
    await flush()
    started[1].onError(new Error('decoder crashed'))

    expect(b.line(), 'an STT error after the model failed').toBe(
      `error:${t('modelFailed', { err: 'out of memory' })}:ABCD`,
    )
  })
})
