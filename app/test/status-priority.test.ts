// What wins on the phone status line and in the glasses header when several things are true at once: recording, an
// error, the daily limit, the link, people in the room, the battery. Only the drawn texts are checked. (Each state on
// its own: status.test.ts.) Run: bun run test from the repo root.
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

const { glassesHeader, phoneStatus } = await import('../src/features/status/model/status')
const { NO_ERRORS, initialState, noteOf, withError } =
  await import('../src/features/status/model/model')
const { createStore } = await import('../src/features/status/model/store')
const { createDisplay } = await import('../src/features/glasses/lib/display')
const { setLangPref, t, tr } = await import('../src/shared/i18n/i18n')
type State = import('../src/features/status/model/model').State
setLangPref('en')

const LIMIT = 'room limit reached for today'
const today = () => new Date().toISOString().slice(0, 10)
const pageError = () => t('pageError')
const store = createStore(initialState())
const set = (patch: Partial<State>) => store.set(patch)

/** The phone status line as drawn now. */
const phone = () => {
  const p = phoneStatus(store.get(), Date.now())

  return p.kind === 'notice' ? `notice:${p.text}` : `${p.dot}:${p.text}:${p.check}`
}

/** The glasses header (the status part) as drawn now. */
const header = () => glassesHeader(store.get(), Date.now()).left
const corner = () =>
  glassesHeader(store.get(), Date.now(), { kind: 'history', top: 1, pending: 0 }).right[0]

beforeEach(() => {
  vi.useFakeTimers()

  store.set({
    ...initialState(),
    room: 'X',
    roomLabel: 'ABCD',
    conn: { kind: 'ok' },
    members: 2,
    modelLabel: 'RU',
  })
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('the phone status line', () => {
  test('recording and transcribing come before an error', () => {
    set(withError(store.get(), 'page', pageError))
    set({ phase: 'rec' })
    expect(phone()).toBe(`listening:${t('recording')}:ABCD`)
    set({ phase: 'stt' })
    expect(phone()).toBe(`connecting:${t('transcribing')}:ABCD`)
    set({ phase: 'idle' })
    expect(phone()).toBe(`error:${t('pageError')}:ABCD`)
  })

  test('an error comes before the daily limit and before the state of the link, even a fatal one', () => {
    set(withError(store.get(), 'stt', () => t('sttError', { err: 'boom' })))
    set({ limit: LIMIT, limitDay: today() })
    expect(phone()).toBe(`error:${t('sttError', { err: 'boom' })}:ABCD`)
    set({ conn: { kind: 'connecting' } })
    expect(phone()).toBe(`error:${t('sttError', { err: 'boom' })}:ABCD`)
    set({ conn: { kind: 'error', text: () => 'access denied', fatal: true } })
    expect(phone()).toBe(`error:${t('sttError', { err: 'boom' })}:ABCD`)
  })

  test('which error: the glasses page first, then the speech model, then recognition; clearing one shows the next', () => {
    const model = () => t('modelFailed', { err: 'out of memory' })
    const stt = () => t('sttError', { err: 'boom' })
    set(withError(store.get(), 'stt', stt))
    set(withError(store.get(), 'model', model))
    set(withError(store.get(), 'page', pageError))
    expect(phone()).toBe(`error:${t('pageError')}:ABCD`)
    set(withError(store.get(), 'page', ''))
    expect(phone()).toBe(`error:${model()}:ABCD`)
    set(withError(store.get(), 'model', ''))
    expect(phone()).toBe(`error:${stt()}:ABCD`)
    set({ errors: NO_ERRORS })
    expect(phone()).toBe('paused::ABCD')
  })

  test('the daily limit while connected; a limit of another day is over', () => {
    set({ limit: LIMIT, limitDay: today() })
    expect(phone()).toBe(`error:${tr(LIMIT)}:ABCD`)
    set({ conn: { kind: 'connecting' } })

    expect(phone(), 'not connected: the link state, not the limit').toBe(
      `connecting:${t('connecting')}:ABCD`,
    )

    set({ conn: { kind: 'ok' }, limitDay: '2000-01-01' })
    expect(phone()).toBe('paused::ABCD')
  })

  test('connected: "only you here", the messages left, the battery, joined by dots; unknown people are not "only you"', () => {
    set({ members: 1, roomLeft: 40, roomLeftDay: today(), battery: 85 })

    expect(phone()).toBe(
      `paused:${t('onlyYou')} · ${t('leftToday', { n: 40 })} · ${t('glassesBattery', { n: 85 })}:ABCD`,
    )

    set({ members: 0, charging: true })

    expect(phone()).toBe(
      `paused:${t('leftToday', { n: 40 })} · ${t('glassesCharging', { n: 85 })}:ABCD`,
    )

    set({ members: 1, roomLeftDay: '2000-01-01', battery: -1 })
    expect(phone(), 'a count of another day is not shown').toBe(`paused:${t('onlyYou')}:ABCD`)
  })

  test('offline: retrying, a fatal error in the server\'s words, or "reconnecting" when nothing is known', () => {
    set({ conn: { kind: 'error', text: () => t('offlineRetrying'), fatal: false } })
    expect(phone()).toBe(`error:${t('offlineRetrying')}:ABCD`)

    set({
      conn: { kind: 'error', text: () => t('retrying', { err: 'room is full' }), fatal: false },
    })

    expect(phone()).toBe(`error:${t('retrying', { err: 'room is full' })}:ABCD`)
    set({ conn: { kind: 'error', text: () => 'access denied', fatal: true } })
    expect(phone()).toBe('error:access denied:ABCD')
    set({ conn: { kind: 'none' } })
    expect(phone()).toBe(`error:${t('reconnecting')}:ABCD`)
    set({ conn: { kind: 'connecting' } })
    expect(phone()).toBe(`connecting:${t('connecting')}:ABCD`)
  })

  test('outside a room: the notice under the join form says why we are back there, else the error', () => {
    set({ room: '', ...withError(store.get(), 'page', pageError) })
    expect(phone()).toBe(`notice:${t('pageError')}`)
    set({ joinNotice: () => t('badServer') })
    expect(phone()).toBe(`notice:${t('badServer')}`)
    set({ joinNotice: '', errors: NO_ERRORS })
    expect(phone()).toBe('notice:')
  })
})

describe('the glasses header', () => {
  test('recording, then transcribing, then the daily limit, then the note, then the hint', () => {
    set({ note: noteOf('a note'), limit: LIMIT, limitDay: today() })
    set({ phase: 'rec' })
    expect(header()).toBe(`#ABCD ${t('gListening')}`)
    set({ phase: 'stt' })
    expect(header()).toBe(`#ABCD ${t('gTranscribing')}`)
    set({ phase: 'idle' })
    expect(header()).toBe(`#ABCD ${t(`g.${LIMIT}`)}`)
    set({ limit: '' })
    expect(header()).toBe('#ABCD RU · a note')
    set({ note: noteOf('') })
    expect(header()).toBe(`#ABCD RU · ${t('tapToTalk')}`)
    set({ modelLabel: '' })
    expect(header()).toBe(`#ABCD ${t('pickOnPhone')}`)
  })

  test('few messages left today: said next to the hint, not next to a note', () => {
    set({ roomLeft: 30, roomCap: 1000, roomLeftDay: today() })
    expect(header()).toBe(`#ABCD RU · ${t('tapToTalk')} · ${t('gLeft', { n: 30 })}`)
    set({ note: noteOf('a note') })
    expect(header()).toBe('#ABCD RU · a note')
    set({ note: noteOf(''), roomLeft: 500 })
    expect(header(), 'plenty left: nothing said').toBe(`#ABCD RU · ${t('tapToTalk')}`)
  })

  test("offline the link state replaces the hint and the note; a fatal error is shown in the server's words", () => {
    set({ note: noteOf('a note'), conn: { kind: 'connecting' } })
    expect(header()).toBe(`#ABCD ${t('gConnecting')}`)
    set({ conn: { kind: 'error', text: () => t('offlineRetrying'), fatal: false } })
    expect(header()).toBe(`#ABCD ${t('offlineRetrying')}`)
    set({ conn: { kind: 'error', text: () => 'access denied', fatal: true } })
    expect(header()).toBe('#ABCD access denied')
    set({ phase: 'rec' })
    expect(header(), 'a recording still says so').toBe(`#ABCD ${t('gListening')}`)
  })

  test('the battery in the corner: unknown, level, charging', () => {
    expect(corner()).toBe('')
    set({ battery: 85 })
    expect(corner()).toBe('85%')
    set({ charging: true })
    expect(corner()).toBe('+85%')
  })

  test('a note goes away by itself after 5 s (the glasses are redrawn); a newer note starts the clock again', async () => {
    const heads: string[] = []
    const bridge = {
      textContainerUpgrade: async (c: { containerID: number; content: string }) => (
        c.containerID === 2 && heads.push(c.content.replace(/\s+$/, '')),
        true
      ),
    }
    // as in main.ts: the display reads the header from the store, a change of the store asks for a redraw
    const display = createDisplay(
      bridge as never,
      view => glassesHeader(store.get(), Date.now(), view),
      {
        list: [],
        generation: 0,
        added: 0,
      },
    )
    store.subscribe(() => display.schedule())
    set({ note: noteOf('first') })
    await vi.advanceTimersByTimeAsync(3000)
    set({ note: noteOf('second') })
    await vi.advanceTimersByTimeAsync(4900)
    expect(header()).toBe('#ABCD RU · second')
    expect(heads.at(-1)).toBe('#ABCD RU · second')
    const before = heads.length
    await vi.advanceTimersByTimeAsync(300) // the note ran out at 5000; the display wakes 50 ms later and writes
    expect(header()).toBe(`#ABCD RU · ${t('tapToTalk')}`)
    expect(heads.at(-1)).toBe(`#ABCD RU · ${t('tapToTalk')}`)
    expect(heads).toHaveLength(before + 1)
  })
})
