// What the room glue does with the relay's answers and with the bridge: user id, errors, rejoin at startup, the Join
// button's checks. (Joining and leaving while keys are derived is room-race.test.ts.) Run: bun run test from the repo root.
import { beforeEach, expect, test, vi } from 'vitest'
const mem = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
  location: { host: 'x', protocol: 'http:' },
})
const { setLangPref } = await import('../src/shared/i18n')
setLangPref('en')

// the field values of the join form
const form = { server: 'wss://relay.example.com', key: '' }
vi.doMock('../src/ui', () => ({
  getServer: () => form.server,
  getKey: () => form.key,
  setServer: (v: string) => (form.server = v),
  setKey: (v: string) => (form.key = v),
  setRoomView() {},
}))

let deriveFails = false
vi.doMock('../src/room/crypto', async importActual => {
  const actual = await importActual<typeof import('../src/room/crypto')>()
  return {
    ...actual,
    deriveRoom: async (secret: string) => {
      if (deriveFails) throw new Error('no subtle')
      return { roomId: `room-${secret}`, check: 'CHK1', tag: (u: number) => u, encrypt: () => '', decrypt: () => null }
    },
  }
})

interface Started {
  opts: Parameters<typeof import('../src/room/relay').startRelay>[0]
  closed: boolean
}
const relays: Started[] = []
vi.doMock('../src/room/relay', async importActual => {
  const actual = await importActual<typeof import('../src/room/relay')>()
  return {
    ...actual,
    startRelay(opts: Started['opts']) {
      const r: Started = { opts, closed: false }
      relays.push(r)
      return { say: () => true, wake() {}, close: () => void (r.closed = true) }
    },
  }
})

const { createRoom } = await import('../src/app/room')
const { state, msg } = await import('../src/app/state')

const SECRET = 'A9S0-6BKP-6KWA-8EMJ'
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0))
}

function rig(opts: { userInfo?: () => Promise<{ uid: number | string; name: string }>; stored?: Record<string, string> } = {}) {
  const stored = new Map(Object.entries(opts.stored ?? {}))
  const bridge = {
    setLocalStorage: async (k: string, v: string) => (stored.set(k, v), true),
    getLocalStorage: async (k: string) => stored.get(k) ?? '',
    getUserInfo: opts.userInfo ?? (async () => ({ uid: '42', name: 'Ann' })),
  }
  const calls: string[] = []
  const status = {
    set: (p: { note?: string; conn?: unknown }) =>
      void calls.push(p.note ? `note ${p.note}` : `conn ${String(msg((p.conn ?? '') as never))}`),
    update: () => void calls.push('update'),
  }
  const messages = { clear: () => void calls.push('clear'), add: (m: { text: string }) => void calls.push(`add ${m.text}`) }
  const display = { schedule: () => void calls.push('schedule') }
  const ptt = { leave() {}, phase: 'idle' }
  const room = createRoom({
    bridge: bridge as never,
    status: status as never,
    messages: messages as never,
    ptt: ptt as never,
    display: display as never,
  })
  return { room, stored, calls }
}
const last = () => relays.at(-1)!

beforeEach(() => {
  relays.length = 0
  deriveFails = false
  form.server = 'wss://relay.example.com'
  form.key = ''
  Object.assign(state, { room: '', roomLabel: '', members: 0, joinNotice: '', conn: '', error: '', note: '', myUid: -1 })
  mem.clear()
})

test('joining: the id from the glasses account (a string in the simulator) becomes a number, the name falls back to u<id>', async () => {
  const { room, stored } = rig()
  await room.join(SECRET)
  expect(last().opts.uid).toBe(42)
  expect(last().opts.name).toBe('Ann')
  expect(last().opts.url).toBe('wss://relay.example.com')
  expect(state.myUid).toBe(42)
  expect(state.roomLabel).toBe('CHK1')
  await flush()
  expect(stored.get('room')).toBe(SECRET)

  const anon = rig({ userInfo: async () => ({ uid: 7, name: '' }) })
  await anon.room.join(SECRET)
  expect(last().opts.name).toBe('u7')
})

test('the glasses cannot say who the user is: a stable per-install id, not 0 for everyone', async () => {
  const failing = async () => {
    throw new Error('bridge timeout')
  }
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const a = rig({ userInfo: failing })
  await a.room.join(SECRET)
  const uid = last().opts.uid
  expect(uid).toBeGreaterThan(2 ** 31)
  expect(state.myUid).toBe(uid)
  await a.room.join(SECRET)
  expect(last().opts.uid, 'the same on the next join').toBe(uid)
  err.mockRestore()
})

test('a device that cannot derive keys: no relay, back to the join screen with the reason', async () => {
  deriveFails = true
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { room } = rig()
  await room.join(SECRET)
  await flush()
  expect(relays).toHaveLength(0)
  expect(state.room).toBe('')
  expect(msg(state.joinNotice)).toMatch(/encryption/i)
  err.mockRestore()
})

test('a fatal error while rejoining the saved room: back to the join screen and say which room and why', async () => {
  const { room } = rig()
  await room.join(SECRET, true)
  last().opts.onState(false, 'access denied', true)
  await flush()
  expect(state.room, 'left the room').toBe('')
  expect(msg(state.joinNotice)).toContain(SECRET)
  expect(msg(state.joinNotice).toLowerCase()).toContain('access denied')
})

test('a fatal error after a manual Join stays on screen; other errors retry', async () => {
  const { room, calls } = rig()
  await room.join(SECRET)
  last().opts.onState(false, 'bad room code', true)
  expect(state.room).toBe(SECRET)
  expect(calls.at(-1)).toMatch(/^conn /)
  last().opts.onState(false, 'room is full', false)
  expect(calls.at(-1)).toMatch(/retrying|full/i)
  last().opts.onState(true, '', false)
  expect(calls.at(-1)).toBe('conn ok')
})

test('messages: another person raises the member count to at least 2; notices and undelivered reach the header', async () => {
  const { room, calls } = rig()
  await room.join(SECRET)
  const { opts } = last()
  opts.onMembers?.(1)
  expect(state.members).toBe(1)
  opts.onMsg({ id: 1, uid: 42, name: 'Ann', text: 'mine', ts: 0 })
  expect(state.members, 'my own message says nothing about others').toBe(1)
  opts.onMsg({ id: 2, uid: 9, name: 'Bob', text: 'hi', ts: 0 })
  expect(state.members).toBe(2)
  expect(calls).toContain('add hi')
  expect(calls).toContain('schedule')
  opts.onUndelivered?.(1)
  expect(calls.at(-1)).toMatch(/^note .*not delivered/)
  opts.onNotice?.('')
  expect(calls.at(-1), 'an empty notice is ignored').toMatch(/not delivered/)
})

test('events of a room that was left are ignored', async () => {
  const { room, calls } = rig()
  await room.join(SECRET)
  const old = last()
  await room.join('')
  expect(old.closed).toBe(true)
  const before = calls.length
  old.opts.onMsg({ id: 5, uid: 9, name: 'Bob', text: 'ghost', ts: 0 })
  old.opts.onState(false, 'access denied', true)
  expect(calls.length).toBe(before)
})

test('the Join button checks the address and the key before it joins, and keeps them for the next start', async () => {
  const a = rig()
  form.server = 'not a host'
  a.room.submit(SECRET)
  expect(msg(state.joinNotice)).toMatch(/address|server/i)
  expect(relays).toHaveLength(0)

  form.server = 'relay.example.com'
  form.key = 'has a space'
  a.room.submit(SECRET)
  expect(msg(state.joinNotice)).toMatch(/key/i)
  expect(relays).toHaveLength(0)

  form.key = 'abcdefghij0123456789'
  a.room.submit(SECRET)
  await flush()
  expect(state.joinNotice).toBe('')
  expect(last().opts.url).toBe('wss://relay.example.com')
  expect(last().opts.key).toBe('abcdefghij0123456789')
  expect(a.stored.get('server')).toBe('relay.example.com')
  expect(a.stored.get('relayKey')).toBe('abcdefghij0123456789')
})

test('restore at startup: fills in the saved server and key and rejoins the saved room', async () => {
  form.server = ''
  const { room } = rig({ stored: { server: 'saved.example.com', relayKey: 'abcdefghij0123456789', room: SECRET } })
  await room.restore()
  await flush()
  expect(form.server).toBe('saved.example.com')
  expect(form.key).toBe('abcdefghij0123456789')
  expect(last().opts.keys.roomId).toBe(`room-${SECRET}`)
})

test('restore: what the user already typed is not overwritten, an old-format room code is forgotten, a manual join wins', async () => {
  form.server = 'typed.example.com'
  const old = rig({ stored: { server: 'saved.example.com', room: 'short' } })
  await old.room.restore()
  expect(form.server).toBe('typed.example.com')
  expect(relays).toHaveLength(0)
  await flush()
  expect(old.stored.get('room')).toBe('')

  const manual = rig({ stored: { room: SECRET } })
  state.room = 'MANUAL-ROOM-CODE'
  await manual.room.restore()
  expect(relays, 'already in a room by hand: no automatic rejoin').toHaveLength(0)
})
