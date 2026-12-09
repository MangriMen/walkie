// Run: bun run test from the repo root. Joining and leaving while the keys are still being derived.
import { expect, test, vi } from 'vitest'

// The real derivation, with 1000 rounds instead of 600 000 (the other tests do the same): the races do not depend on its length.
vi.doMock('../model/crypto', async importActual => {
  const actual = await importActual<typeof import('../model/crypto')>()

  return { ...actual, deriveRoom: (secret: string) => actual.deriveRoom(secret, 1000) }
})

const mem = new Map<string, string>()
const sockets: string[] = []

class FakeWs {
  static OPEN = 1
  readyState = 0
  constructor(url: string) {
    sockets.push(url)
  }
  send() {}
  close() {}
  addEventListener() {}
  set onopen(_: unknown) {}
  set onmessage(_: unknown) {}
  set onclose(_: unknown) {}
  set onerror(_: unknown) {}
}

Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })

Object.assign(globalThis, {
  window: globalThis,
  addEventListener() {},
  removeEventListener() {},
  WebSocket: FakeWs,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x', protocol: 'http:' },
})

const form = { server: 'ws://127.0.0.1:1', key: '' }
const { createRoom } = await import('../lib/room')
const { initialState } = await import('@/features/status/model/model')
const { createStore } = await import('@/features/status/model/store')
const { secretOk } = await import('../model/crypto')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

test('join / leave races', async () => {
  const stored = new Map<string, string>()
  const bridge: any = {
    setLocalStorage: async (k: string, v: string) => (stored.set(k, v), true),
    getLocalStorage: async (k: string) => stored.get(k) ?? '',
    getUserInfo: async () => ({ uid: 7, name: 'me' }),
  }
  const store = createStore(initialState())
  const messages: any = { clear() {}, add() {}, render() {}, list: [] }
  const ptt: any = { leave() {}, phase: 'idle' }
  const display: any = { schedule() {} }
  const view = { fill: () => form, putBack() {} }
  const room = createRoom({ bridge, store, messages, ptt, display, view })

  // find a valid secret by trying the generator-compatible shape
  const SECRET = 'AAAA-BBBB-CCCC-DDDD'
  const valid = secretOk(SECRET) ? SECRET : 'A9S0-6BKP-6KWA-8EMJ'
  ok(secretOk(valid), 'test secret is valid')

  // join, then leave before the keys are ready: nothing connects
  // (nothing joined yet)
  const a = room.submit(valid, form)
  room.leave()
  await a
  await sleep(150)
  ok(sockets.length === 0, 'join then leave before the keys are ready: no connection')
  await sleep(100)
  ok(stored.get('room') === '', 'the stored room is empty after Leave')

  sockets.length = 0
  const c = room.submit(valid, form)
  const d = room.submit('BBBB-CCCC-DDDD-EEEE', form)
  await Promise.all([c, d])
  await sleep(300)
  ok(sockets.length === 1, `only the last join connects (${sockets.length})`)

  // restore after the user joined and left by hand does not rejoin
  sockets.length = 0
  stored.set('room', valid)
  room.leave()
  await room.restore()
  await sleep(300)
  ok(sockets.length === 0 && store.get().room === '', 'restore after join+leave does not rejoin')
})
