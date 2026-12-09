// What the glasses' taps, menu and lifecycle events do in the app: the real push-to-talk, the real store and the real
// glasses header, wired as main.ts wires them; the events go in through a fake bridge. Run: bun run test from the
// repo root.
import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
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

const { listenToGlasses } = await import('../src/app/glassesInput')
const { createTalk } = await import('../src/features/speech/lib/talk')
const { glassesHeader } = await import('../src/features/status/model/status')
const { initialState } = await import('../src/features/status/model/model')
const { createStore } = await import('../src/features/status/model/store')
type State = import('../src/features/status/model/model').State
const { setLangPref, t, tr } = await import('../src/shared/i18n/i18n')
setLangPref('en')

type ModelState = import('../src/features/speech/lib/recognizer').ModelState
const TAP = { sysEvent: {} }
const MENU_CANCEL = { menuItemClickEvent: { itemID: 2 } }
const BACKGROUND = { sysEvent: { eventType: OsEventTypeList.FOREGROUND_EXIT_EVENT } }
const FOREGROUND = { sysEvent: { eventType: OsEventTypeList.FOREGROUND_ENTER_EVENT } }

/** The number of the last recording begun: the recognizer gives it back with the text. */
let utt = 0

function rig(model: { state?: ModelState; client?: boolean } = {}) {
  const log: string[] = []
  const said: string[] = []
  const notes: string[] = [] // every header note written into the store, in order

  let handler: (e: unknown) => void = () => {}

  const bridge = {
    onEvenHubEvent: (h: (e: unknown) => void) => ((handler = h), () => {}),
    shutDownPageContainer() {},
  }
  const recognizer = {
    client:
      model.client === false
        ? null
        : {
            begin: (n: number) => void (utt = n),
            end() {},
            cancel: () => void log.push('stt cancel'),
            sendPcm() {},
            close() {},
          },
    modelState: model.state ?? 'ready',
    start: () => void log.push('model start'),
    listen() {},
  }
  const store = createStore<State>({
    ...initialState(),
    room: 'X',
    roomLabel: 'ABCD',
    conn: { kind: 'ok' },
    members: 2,
    modelLabel: 'RU',
  })
  const set = store.set

  store.set = patch => {
    if (patch.note?.text) {
      notes.push(patch.note.text)
    }

    set(patch)
  }

  // as in main.ts
  const talk = createTalk({
    store,
    recognizer: recognizer as never,
    mic: on => void log.push(on ? 'mic on' : 'mic off'),
  })
  talk.sendTo({ say: text => (said.push(text), true) })
  const ptt = talk.ptt
  /** The glasses header as drawn now. */
  const header = () => glassesHeader(store.get(), Date.now()).left
  const display = { follow() {}, setHidden() {}, hidden: () => false, edge() {} }

  listenToGlasses({
    bridge: bridge as never,
    store,
    display: display as never,
    ptt,
    recognizer: recognizer as never,
    room: { wake: () => void log.push('wake') } as never,
    exit() {},
  })

  return { send: (e: unknown) => handler(e), ptt, store, header, log, said, notes }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('a tap', () => {
  test('in a room with a ready model starts recording; the next one sends it to the recognizer', () => {
    const { send, ptt, header, log } = rig()
    send(TAP)
    expect(ptt.phase).toBe('rec')
    expect(log).toEqual(['mic on'])
    expect(header()).toBe(`#ABCD ${t('gListening')}`)
    vi.advanceTimersByTime(1000)
    send(TAP)
    expect(ptt.phase).toBe('stt')
    expect(header()).toBe(`#ABCD ${t('gTranscribing')}`)
  })

  test('outside a room, or while offline, does nothing', () => {
    const a = rig()
    a.store.set({ room: '' })
    a.send(TAP)
    a.store.set({ room: 'X', conn: { kind: 'connecting' } })
    a.send(TAP)
    expect(a.ptt.phase).toBe('idle')
    expect(a.log).toEqual([])
    expect(a.notes).toEqual([])
  })

  test.each([
    ['no model chosen', { state: 'unchosen', client: false }, 'pickOnPhone'],
    ['the model still loading', { state: 'loading' }, 'loadingModel'],
    ['the model not downloaded', { state: 'missing' }, 'downloadOnPhone'],
  ] as const)('with %s: no recording, the header says what to do', (_, model, note) => {
    const { send, ptt, header, log } = rig(model)
    send(TAP)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual([])
    expect(header()).toContain(t(note))
  })

  test('with a model that failed to load: it is started again, no recording yet', () => {
    const { send, ptt, header, log } = rig({ state: 'failed' })
    send(TAP)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['model start'])
    expect(header()).toContain(t('loadingModel'))
  })

  test('with the daily limit reached: no recording, the limit is told before anything is said', () => {
    const { send, ptt, store, log, notes } = rig()

    store.set({
      limit: 'room limit reached for today',
      limitDay: new Date().toISOString().slice(0, 10),
    })

    send(TAP)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual([])
    expect(notes).toEqual([tr('room limit reached for today')])
  })
})

describe('the menu "cancel"', () => {
  test('during a recording: mic off, back to idle, the header says "recording cancelled"', () => {
    const { send, ptt, header, log } = rig()
    send(TAP)
    vi.advanceTimersByTime(1000)
    send(MENU_CANCEL)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['mic on', 'mic off', 'stt cancel'])
    expect(header()).toContain(t('recCancelled'))
  })

  // Was a bug: glassesInput.ts cancelRecording() set the note itself after ptt.cancel() had already told it through
  // changed(): the header was set (and redrawn) twice.
  test('during a recording: the note is set once', () => {
    const { send, notes } = rig()
    send(TAP)
    vi.advanceTimersByTime(1000)
    send(MENU_CANCEL)
    expect(notes.filter(n => n === t('recCancelled'))).toHaveLength(1)
  })

  // Was a bug: with nothing being recorded ptt.cancel() does nothing, but glassesInput.ts still showed "recording cancelled".
  test('with nothing being recorded: no note', () => {
    const { send, header, notes } = rig()
    send(MENU_CANCEL)
    expect(notes).toEqual([])
    expect(header()).not.toContain(t('recCancelled'))
  })
})

describe('background and foreground', () => {
  test('to the background while recording: the recording is dropped, mic off, the header says so', () => {
    const { send, ptt, header, log } = rig()
    send(TAP)
    vi.advanceTimersByTime(1000)
    send(BACKGROUND)
    expect(ptt.phase).toBe('idle')
    expect(log.filter(l => l.startsWith('mic'))).toEqual(['mic on', 'mic off'])
    expect(header()).toContain(t('recCancelled'))
  })

  test('to the background while transcribing: the transcript still goes out', () => {
    const { send, ptt, said, log } = rig()
    send(TAP)
    vi.advanceTimersByTime(1000)
    send(TAP)
    send(BACKGROUND)
    expect(ptt.phase).toBe('stt')
    expect(log).not.toContain('stt cancel')
    ptt.onText('still sent', utt)
    expect(said).toEqual(['still sent'])
  })

  test('back to the foreground: the link is checked, and the store says so (everything is drawn again)', () => {
    const { send, store, log } = rig()
    send(BACKGROUND)
    expect(store.get().foreground).toBe(false)
    let changes = 0
    store.subscribe(() => void changes++)
    send(FOREGROUND)
    expect(log).toEqual(['wake'])
    expect(store.get().foreground).toBe(true)
    expect(changes).toBe(1)
  })
})
