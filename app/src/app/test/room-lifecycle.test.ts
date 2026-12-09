// The room from joining to leaving, end to end through the real relay client, the real store and its one redraw
// (app/redraw.ts, as main.ts connects it): only the WebSocket
// is fake, and the key derivation is held until the test lets it finish (the keys themselves are real). What is checked
// is what the user sees (the phone status line as the screen words the store, the glasses header, the feed) and what
// is kept in the bridge storage.
// (The room glue against a fake relay: room-flow.test.ts; races with real key derivation: room-race.test.ts.)
// Run: bun run test from the repo root.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const sockets: FakeWs[] = []

class FakeWs {
  static CONNECTING = 0
  static OPEN = 1
  readyState = 0
  sent: string[] = []
  closedByClient = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  constructor(
    public url: string,
    public protocols: string[],
  ) {
    sockets.push(this)
  }
  send(s: string) {
    this.sent.push(s)
  }
  close() {
    this.closedByClient = true

    if (this.readyState < 2) {
      this.readyState = 2
    }
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  receive(o: unknown) {
    if (this.readyState === 1) {
      this.onmessage?.({ data: JSON.stringify(o) })
    }
  }
  drop(code = 1006) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })

Object.assign(globalThis, {
  window: globalThis,
  WebSocket: FakeWs,
  addEventListener() {},
  removeEventListener() {},
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x', protocol: 'http:' },
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
})

// The phone screen: the join form fields and the feed as drawn (the status line: line() below).
const form = { server: 'wss://relay.example.com', key: '' }
const feeds: string[][] = []

const A = 'A9S0-6BKP-6KWA-8EMJ'
const B = 'BBBB-CCCC-DDDD-EEEE'
const realCrypto = await vi.importActual<typeof import('@/features/room/model/crypto')>(
  '@/features/room/model/crypto',
)
type Keys = Awaited<ReturnType<typeof realCrypto.deriveRoom>>
const keysOf = new Map<string, Keys>()

for (const s of [A, B]) {
  keysOf.set(s, await realCrypto.deriveRoom(s, 1000))
}

// held = true: deriveRoom waits until the test releases it (a slow phone)
let held = false
const deriving: { secret: string; release(): void }[] = []

vi.doMock('@/features/room/model/crypto', () => ({
  ...realCrypto,
  deriveRoom: (secret: string) =>
    new Promise<Keys>(resolve => {
      const release = () => resolve(keysOf.get(secret)!)

      if (held) {
        deriving.push({ secret, release })
      } else {
        release()
      }
    }),
}))

const { createRoom } = await import('@/features/room/lib/room')
const { connectRedraw } = await import('@/app/redraw')
const { createMessages } = await import('@/features/messages/lib/messages')
const { initialState, msg } = await import('@/features/status/model/model')
const { glassesHeader, phoneStatus } = await import('@/features/status/model/status')
const { createStore } = await import('@/features/status/model/store')
const { setLangPref, t } = await import('@/shared/i18n/i18n')
setLangPref('en')

const check = (s: string) => keysOf.get(s)!.check
const roomId = (s: string) => keysOf.get(s)!.roomId

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await vi.advanceTimersByTimeAsync(0)
  }

  await vi.advanceTimersByTimeAsync(20) // the fake timers also run requestAnimationFrame (16 ms)
}

const release = (secret: string) => deriving.find(d => d.secret === secret)!.release()
/** The store of the test: a new one for each. */
let store = createStore(initialState())
const state = () => store.get()

/** The phone status line (or the notice under the join form) as the screen draws it now: phoneStatus of the store. */
function line() {
  const p = phoneStatus(store.get(), Date.now())

  return p.kind === 'notice' ? `notice:${p.text}` : `${p.dot}:${p.text}:${p.check}`
}

function rig(
  opts: {
    stored?: Record<string, string>
    userInfo?: () => Promise<{ uid: number; name: string }>
  } = {},
) {
  const stored = new Map(Object.entries(opts.stored ?? {}))
  const bridge = {
    setLocalStorage: async (k: string, v: string) => (stored.set(k, v), true),
    getLocalStorage: async (k: string) => stored.get(k) ?? '',
    getUserInfo: opts.userInfo ?? (async () => ({ uid: 42, name: 'Ann' })),
  }
  const count = { redraws: 0, schedules: 0, leaves: 0 }

  // the glasses redraws asked for
  connectRedraw(store, { glasses: () => void count.redraws++ })

  const messages = createMessages({
    myUid: () => store.get().myUid,
    show: list => void feeds.push(list.map(m => m.text)),
  })
  const room = createRoom({
    bridge: bridge as never,
    store,
    messages,
    ptt: { phase: 'idle', leave: () => void count.leaves++ } as never,
    display: { schedule: () => void count.schedules++ } as never,
    // the ui's fillJoinForm: a field the user is already typing in is kept
    view: {
      fill: saved => ((form.server ||= saved.server), (form.key ||= saved.key), { ...form }),
      putBack() {},
    },
  })
  /** The glasses header (the status part) as drawn now. */
  const header = () => glassesHeader(store.get(), Date.now()).left

  return { room, header, messages, stored, count }
}

/** The relay accepts the socket: open, then "joined". */
const accept = (ws: FakeWs, members = 1) => {
  ws.open()
  ws.receive({ type: 'joined', epoch: 'e1', members })
}

const say = (
  ws: FakeWs,
  secret: string,
  { id, uid, text }: { id: number; uid: number; text: string },
) =>
  ws.receive({
    type: 'msg',
    id,
    c: keysOf.get(secret)!.encrypt({ u: uid, n: uid === 42 ? 'Ann' : 'Bob', t: text, c: id, s: 0 }),
  })

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  sockets.length = 0
  feeds.length = 0
  deriving.length = 0
  held = false
  form.server = 'wss://relay.example.com'
  form.key = ''
  mem.clear()
  store = createStore(initialState())
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('joining', () => {
  test('restore at startup rejoins the saved room by itself: connecting, then connected and alone', async () => {
    form.server = ''
    const { room, header } = rig({ stored: { server: 'saved.example.com', room: A } })
    await room.restore()
    await flush()
    expect(sockets).toHaveLength(1)
    expect(sockets[0].url).toBe(`wss://saved.example.com/?room=${roomId(A)}`)
    expect(state().room).toBe(A)
    // the check code is drawn as soon as the keys are derived (it used to wait for the next redraw: the link coming up)
    expect(line()).toBe(`connecting:${t('connecting')}:${check(A)}`)
    expect(header()).toBe(`#${check(A)} ${t('gConnecting')}`)
    accept(sockets[0])
    await flush()
    expect(line()).toBe(`paused:${t('onlyYou')}:${check(A)}`)
    expect(header()).toMatch(new RegExp(`^#${check(A)} `))
    expect(header()).not.toContain(t('gConnecting'))
  })

  test('the access key travels as a subprotocol next to the protocol version', async () => {
    form.key = 'abcdefghij0123456789'
    const { room } = rig()
    await room.submit(A, form)
    expect(sockets[0].protocols).toEqual(['walkie-v2', 'k.abcdefghij0123456789'])
  })

  test('a message from another person: added to the feed, the glasses redraw, the member count goes to 2', async () => {
    const { room, messages, count } = rig()
    await room.submit(A, form)
    accept(sockets[0])
    const schedules = count.schedules
    say(sockets[0], A, { id: 1, uid: 9, text: 'hi from Bob' })
    await flush()
    expect(messages.list.map(m => [m.name, m.text])).toEqual([['Bob', 'hi from Bob']])
    expect(feeds.at(-1)).toEqual(['hi from Bob'])
    expect(count.schedules).toBeGreaterThan(schedules)
    expect(state().members).toBe(2)
  })

  // Was a bug: room.ts onMsg raised state.members to 2 but nothing redrew the status, so the phone kept saying "only you
  // here" until something else redrew it.
  test('a message from another person redraws the status line: "only you here" goes away', async () => {
    const { room } = rig()
    await room.submit(A, form)
    accept(sockets[0])
    await flush()
    expect(line()).toBe(`paused:${t('onlyYou')}:${check(A)}`)
    say(sockets[0], A, { id: 1, uid: 9, text: 'hi from Bob' })
    await flush()
    expect(line()).not.toContain(t('onlyYou'))
  })

  test('leaving closes the link: the relay is told, the recording is dropped, the join screen and the storage are empty', async () => {
    const { room, stored, count, messages } = rig()
    await room.submit(A, form)
    accept(sockets[0])
    const leaves = count.leaves
    room.leave()
    await flush()
    expect(sockets[0].sent.at(-1)).toBe('{"type":"leave"}')
    expect(sockets[0].closedByClient).toBe(true)
    expect(count.leaves).toBe(leaves + 1)
    expect(state().room).toBe('')
    expect(stored.get('room')).toBe('')
    expect(line()).toBe('notice:')

    // a frame the old socket still had in flight: the closed relay reports nothing, the feed stays empty
    sockets[0].onmessage?.({
      data: JSON.stringify({
        type: 'msg',
        id: 9,
        c: keysOf.get(A)!.encrypt({ u: 9, n: 'Bob', t: 'ghost', c: 9, s: 0 }),
      }),
    })

    sockets[0].drop()
    await flush()
    expect(messages.list).toEqual([])
    expect(line()).toBe('notice:')
    vi.advanceTimersByTime(600_000)
    expect(sockets).toHaveLength(1)
  })
})

describe('while the keys are being derived', () => {
  test('Leave: nothing of the old room is applied, nothing connects, the saved room stays empty', async () => {
    held = true
    const { room, stored } = rig({ stored: { room: '' } })
    const joining = room.submit(A, form)
    await flush()

    expect(line(), 'the line is drawn before the check code is known').toBe(
      `connecting:${t('connecting')}:`,
    )

    room.leave()
    release(A)
    await joining
    await flush()
    vi.advanceTimersByTime(600_000)
    expect(sockets).toHaveLength(0)
    expect(state().room).toBe('')
    expect(state().roomLabel).not.toBe(check(A))
    expect(stored.get('room')).toBe('')
    expect(line()).toBe('notice:')
  })

  test('Leave while the glasses are asked who the user is: nothing connects, the saved room stays empty', async () => {
    let answer!: (v: { uid: number; name: string }) => void
    const { room, stored } = rig({ userInfo: () => new Promise(r => (answer = r)) })
    const joining = room.submit(A, form)
    await flush()
    room.leave()
    answer({ uid: 42, name: 'Ann' })
    await joining
    await flush()
    vi.advanceTimersByTime(600_000)
    expect(sockets).toHaveLength(0)
    expect(state().room).toBe('')
    expect(stored.get('room')).toBe('')
  })

  test.each([
    ['the old keys come first', [A, B]],
    ['the new keys come first', [B, A]],
  ])('switching rooms: only the last one connects and is saved (%s)', async (_, order) => {
    held = true
    const { room, stored, header } = rig()
    const first = room.submit(A, form)
    await flush()
    const second = room.submit(B, form)
    await flush()

    for (const s of order) {
      release(s)
      await flush()
    }

    await Promise.all([first, second])
    await flush()
    expect(sockets.map(s => s.url)).toEqual([`wss://relay.example.com/?room=${roomId(B)}`])
    expect(state().room).toBe(B)
    expect(state().roomLabel).toBe(check(B))
    expect(stored.get('room')).toBe(B)
    accept(sockets[0])
    expect(header()).toMatch(new RegExp(`^#${check(B)} `))
  })
})

describe('a wrong access key', () => {
  test('after a manual Join: the relay refuses, the error stays on screen, no retries, still in the room', async () => {
    form.key = 'wrongkey0123'
    const { room, header } = rig()
    await room.submit(A, form)
    sockets[0].drop(4401) // the relay closes with "denied"
    await flush()
    vi.advanceTimersByTime(600_000)
    expect(sockets).toHaveLength(1)
    expect(state().room).toBe(A)
    expect(line()).toBe(`error:access denied:${check(A)}`)
    expect(header()).toBe(`#${check(A)} access denied`)
  })

  test('when rejoining the saved room at startup: back to the join screen, saying which room and why', async () => {
    const { room, stored } = rig({ stored: { room: A, relayKey: 'wrongkey0123' } })
    await room.restore()
    await flush()
    expect(form.key).toBe('wrongkey0123')
    sockets[0].open()
    sockets[0].receive({ type: 'error', message: 'access denied' })
    await flush()
    vi.advanceTimersByTime(600_000)
    expect(sockets).toHaveLength(1)
    expect(state().room).toBe('')
    expect(stored.get('room')).toBe('')
    expect(msg(state().joinNotice)).toBe(t('cannotRejoin', { code: A, err: 'access denied' }))
    expect(line()).toBe(`notice:${t('cannotRejoin', { code: A, err: 'access denied' })}`)
  })

  test('after the saved room was rejoined fine: a later refusal is not "cannot rejoin", the room stays with the error', async () => {
    const { room, stored, header } = rig({ stored: { room: A, relayKey: 'wrongkey0123' } })
    await room.restore()
    await flush()
    sockets[0].open()
    accept(sockets[0])
    expect(state().room).toBe(A)
    sockets[0].drop(4401) // later the server wants another key
    await flush()
    vi.advanceTimersByTime(600_000)
    expect(state().room).toBe(A)
    expect(stored.get('room')).toBe(A)
    expect(state().joinNotice).toBeFalsy()
    expect(line()).toBe(`error:access denied:${check(A)}`)
    expect(header()).toBe(`#${check(A)} access denied`)
  })
})
