// What the room glue does with the relay's answers and with the bridge: user id, errors, rejoin at startup, the Join
// button's checks. (Joining and leaving while keys are derived is room-race.test.ts.) Run: bun run test from the repo root.
import { beforeEach, expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
  location: { host: 'x', protocol: 'http:' },
})

const { setLangPref } = await import('../src/shared/i18n/i18n')
setLangPref('en')

// the field values of the join form, as the ui hands them to submit() and returns them from fill()
const form = { server: 'wss://relay.example.com', key: '' }

let deriveFails = false

vi.doMock('../src/features/room/model/crypto', async importActual => {
  const actual = await importActual<typeof import('../src/features/room/model/crypto')>()

  return {
    ...actual,
    deriveRoom: async (secret: string) => {
      if (deriveFails) {
        throw new Error('no subtle')
      }

      return {
        roomId: `room-${secret}`,
        check: 'CHK1',
        tag: (u: number) => u,
        encrypt: () => '',
        decrypt: () => null,
      }
    },
  }
})

interface Started {
  opts: Parameters<typeof import('../src/features/room/api/relay').startRelay>[0]
  closed: boolean
}
const relays: Started[] = []

vi.doMock('../src/features/room/api/relay', async importActual => {
  const actual = await importActual<typeof import('../src/features/room/api/relay')>()

  return {
    ...actual,
    startRelay(opts: Started['opts']) {
      const r: Started = { opts, closed: false }
      relays.push(r)

      return { say: () => true, wake() {}, close: () => void (r.closed = true) }
    },
  }
})

const { createRoom } = await import('../src/features/room/lib/room')
const { initialState, msg } = await import('../src/features/status/model/model')
const { createStore } = await import('../src/features/status/model/store')
type State = import('../src/features/status/model/model').State
type JoinForm = import('../src/features/room/model/roomForm').JoinForm

const SECRET = 'A9S0-6BKP-6KWA-8EMJ'

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(r => setTimeout(r, 0))
  }
}

/** The store of the test (a new one for each). */
let store = createStore(initialState())

function rig(
  opts: {
    userInfo?: () => Promise<{ uid: number | string; name: string }>
    stored?: Record<string, string>
  } = {},
) {
  const stored = new Map(Object.entries(opts.stored ?? {}))
  const bridge = {
    setLocalStorage: async (k: string, v: string) => (stored.set(k, v), true),
    getLocalStorage: async (k: string) => stored.get(k) ?? '',
    getUserInfo: opts.userInfo ?? (async () => ({ uid: '42', name: 'Ann' })),
  }
  const calls: string[] = []
  const write = store.set

  store.set = (patch: Partial<State>) => {
    calls.push(`set ${Object.keys(patch).join(',')}`) // every write into the store, by the fields it changes
    write(patch)
  }

  const messages = {
    clear: () => void calls.push('clear'),
    add: (m: { text: string }) => void calls.push(`add ${m.text}`),
  }
  const display = { schedule: () => void calls.push('schedule') }
  const ptt = { leave() {}, phase: 'idle' }
  const fills: JoinForm[] = [] // what restore() asked the join form to fill in

  // the ui's fillJoinForm: a field the user is already typing in is kept
  const fill = (saved: JoinForm) => {
    fills.push(saved)
    form.server ||= saved.server
    form.key ||= saved.key

    return { ...form }
  }

  const room = createRoom({
    bridge: bridge as never,
    store,
    messages: messages as never,
    ptt: ptt as never,
    display: display as never,
    view: { fill, putBack() {} },
  })

  return { room, stored, calls, fills }
}

const last = () => relays.at(-1)!

/** The link text in the store. */

const link = () => {
  const { conn } = store.get()

  return conn.kind === 'error' ? `${msg(conn.text)}${conn.fatal ? ' (fatal)' : ''}` : conn.kind
}

beforeEach(() => {
  relays.length = 0
  deriveFails = false
  form.server = 'wss://relay.example.com'
  form.key = ''
  store = createStore(initialState())
  mem.clear()
})

test('joining: the id from the glasses account (a string in the simulator) becomes a number, the name falls back to u<id>', async () => {
  const { room, stored } = rig()
  await room.submit(SECRET, form)
  expect(last().opts.uid).toBe(42)
  expect(last().opts.name).toBe('Ann')
  expect(last().opts.url).toBe('wss://relay.example.com')
  expect(store.get().myUid).toBe(42)
  expect(store.get().roomLabel).toBe('CHK1')
  await flush()
  expect(stored.get('room')).toBe(SECRET)

  const anon = rig({ userInfo: async () => ({ uid: 7, name: '' }) })
  await anon.room.submit(SECRET, form)
  expect(last().opts.name).toBe('u7')
})

test('the glasses cannot say who the user is: a stable per-install id, not 0 for everyone', async () => {
  const failing = async () => {
    throw new Error('bridge timeout')
  }

  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const a = rig({ userInfo: failing })
  await a.room.submit(SECRET, form)
  const uid = last().opts.uid
  expect(uid).toBeGreaterThan(2 ** 31)
  expect(store.get().myUid).toBe(uid)
  await a.room.submit(SECRET, form)
  expect(last().opts.uid, 'the same on the next join').toBe(uid)
  err.mockRestore()
})

test('a device that cannot derive keys: no relay, back to the join screen with the reason', async () => {
  deriveFails = true
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { room } = rig()
  await room.submit(SECRET, form)
  await flush()
  expect(relays).toHaveLength(0)
  expect(store.get().room).toBe('')
  expect(msg(store.get().joinNotice)).toMatch(/encryption/i)
  err.mockRestore()
})

test('a fatal error while rejoining the saved room: back to the join screen and say which room and why', async () => {
  const { room, stored } = rig({ stored: { room: SECRET } })
  await room.restore()
  await flush()
  last().opts.onState(false, 'access denied', true)
  await flush()
  expect(store.get().room, 'left the room').toBe('')
  expect(msg(store.get().joinNotice)).toContain(SECRET)
  expect(msg(store.get().joinNotice).toLowerCase()).toContain('access denied')
  expect(last().closed, 'its relay is closed').toBe(true)
  await flush()
  expect(stored.get('room'), 'not rejoined at the next start').toBe('')
})

test('a fatal error after a manual Join stays on screen; other errors retry', async () => {
  const { room, calls } = rig()
  await room.submit(SECRET, form)
  last().opts.onState(false, 'bad room code', true)
  expect(store.get().room).toBe(SECRET)
  expect(calls.at(-1)).toBe('set conn,note')
  expect(link()).toBe('bad room code (fatal)')
  last().opts.onState(false, 'room is full', false)
  expect(link()).toMatch(/retrying|full/i)
  expect(link()).not.toContain('fatal')
  last().opts.onState(true, '', false)
  expect(link()).toBe('ok')
})

test('messages: another person raises the member count to at least 2; notices and undelivered reach the header', async () => {
  const { room, calls } = rig()
  await room.submit(SECRET, form)
  const { opts } = last()
  opts.onMembers?.(1)
  expect(store.get().members).toBe(1)
  opts.onMsg({ id: 1, uid: 42, name: 'Ann', text: 'mine', ts: 0 })
  expect(store.get().members, 'my own message says nothing about others').toBe(1)
  opts.onMsg({ id: 2, uid: 9, name: 'Bob', text: 'hi', ts: 0 })
  expect(store.get().members).toBe(2)
  expect(calls).toContain('add hi')
  expect(calls).toContain('schedule')
  opts.onUndelivered?.(1)
  expect(calls.at(-1)).toBe('set note')
  expect(store.get().note.text).toMatch(/not delivered/)
  const writes = calls.length
  opts.onNotice?.('')
  expect(calls, 'an empty notice is ignored').toHaveLength(writes)
  expect(store.get().note.text).toMatch(/not delivered/)
})

// Events of a room that was left are not filtered here: the relay reports nothing after close() (relay-lifecycle.test.ts;
// end to end with the real relay: room-lifecycle.test.ts). What the room must do is close it, on Leave and on a switch.
test('leaving, or joining another room, closes the relay of the room before', async () => {
  const { room } = rig()
  await room.submit(SECRET, form)
  const first = last()
  room.leave()
  expect(first.closed).toBe(true)
  expect(store.get().room).toBe('')
  await room.submit(SECRET, form)
  const second = last()
  expect(second).not.toBe(first)
  await room.submit('BBBB-CCCC-DDDD-EEEE', form)
  expect(second.closed).toBe(true)
  expect(last().closed).toBe(false)
})

test('the Join button checks the address and the key before it joins, and keeps them for the next start', async () => {
  const a = rig()
  form.server = 'not a host'
  void a.room.submit(SECRET, form)
  expect(msg(store.get().joinNotice)).toMatch(/address|server/i)
  expect(relays).toHaveLength(0)

  form.server = 'relay.example.com'
  form.key = 'has a space'
  void a.room.submit(SECRET, form)
  expect(msg(store.get().joinNotice)).toMatch(/key/i)
  expect(relays).toHaveLength(0)

  form.key = 'abcdefghij0123456789'
  void a.room.submit(SECRET, form)
  await flush()
  expect(store.get().joinNotice).toBe('')
  expect(last().opts.url).toBe('wss://relay.example.com')
  expect(last().opts.key).toBe('abcdefghij0123456789')
  expect(a.stored.get('server')).toBe('relay.example.com')
  expect(a.stored.get('relayKey')).toBe('abcdefghij0123456789')
})

test('restore at startup: fills in the saved server and key and rejoins the saved room', async () => {
  form.server = ''
  const { room, fills } = rig({
    stored: { server: 'saved.example.com', relayKey: 'abcdefghij0123456789', room: SECRET },
  })
  await room.restore()
  await flush()

  expect(fills).toEqual([
    { server: 'saved.example.com', key: 'abcdefghij0123456789', room: SECRET },
  ])

  expect(form.server).toBe('saved.example.com')
  expect(form.key).toBe('abcdefghij0123456789')
  expect(last().opts.keys.roomId).toBe(`room-${SECRET}`)
  expect(last().opts.url, 'joined with the form as filled in').toBe('wss://saved.example.com')
  expect(last().opts.key).toBe('abcdefghij0123456789')
})

test('restore: the room is rejoined with the form the ui returns (what the user already typed is kept by the ui)', async () => {
  form.server = 'typed.example.com'
  const { room } = rig({ stored: { server: 'saved.example.com', room: SECRET } })
  await room.restore()
  await flush()
  expect(form.server).toBe('typed.example.com')
  expect(last().opts.url).toBe('wss://typed.example.com')
})

test('restore: an old-format room code is forgotten, a manual join wins', async () => {
  const old = rig({ stored: { server: 'saved.example.com', room: 'short' } })
  await old.room.restore()
  expect(relays).toHaveLength(0)
  await flush()
  expect(old.stored.get('room')).toBe('')

  const manual = rig({ stored: { room: SECRET } })
  store.set({ room: 'MANUAL-ROOM-CODE' })
  await manual.room.restore()
  expect(relays, 'already in a room by hand: no automatic rejoin').toHaveLength(0)
})
