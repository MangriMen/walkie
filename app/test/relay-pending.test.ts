// What the relay client does with a message that was said while the link was down. Run: bun run test from the repo root.
import { expect, test, vi } from 'vitest'

const sockets: FakeWs[] = []

class FakeWs {
  static OPEN = 1
  static CONNECTING = 0
  readyState = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  constructor() {
    sockets.push(this)
  }
  send(s: string) {
    this.sent.push(s)
  }
  close() {}
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  receive(o: unknown) {
    this.onmessage?.({ data: JSON.stringify(o) })
  }
}

Object.assign(globalThis, {
  window: globalThis,
  WebSocket: FakeWs,
  location: { host: 'x', protocol: 'http:' },
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  addEventListener() {},
  removeEventListener() {},
})

Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })
const { startRelay } = await import('../src/features/room/api/relay')
const { deriveRoom, generateSecret } = await import('../src/features/room/model/crypto')

const keys = await deriveRoom(generateSecret(), 1000)

function start() {
  const undelivered: number[] = []
  const got: string[] = []
  const limits: string[] = []
  const refused: string[] = []
  sockets.length = 0
  const client = startRelay({
    url: 'ws://127.0.0.1:1',
    keys,
    key: '',
    uid: 7,
    name: 'Ann',
    onMsg: m => void got.push(m.text),
    onReset() {},
    onUndelivered: n => void undelivered.push(n),
    onLimit: m => void limits.push(m),
    onRefused: text => void refused.push(text),
    onState() {},
  })

  return { client, undelivered, got, limits, refused }
}

const joined = (ws: FakeWs, epoch = 'e1') => ws.receive({ type: 'joined', epoch, members: 1 })
const says = (ws: FakeWs) =>
  ws.sent
    .map(s => JSON.parse(s))
    .filter(m => m.type === 'say')
    .map(m => keys.decrypt(m.c)!)

test('a message resent after a reconnect keeps the time it was said', () => {
  vi.useFakeTimers()
  vi.setSystemTime(1_700_000_000_000)
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.5) // no jitter: the attempt alive at 40 s is known
  const { client } = start()
  sockets[0].open()
  joined(sockets[0])
  expect(client.say('hello')).toBe(true)
  const first = says(sockets[0])[0]
  expect(first.s).toBe(1_700_000_000_000)

  sockets[0].onclose?.({ code: 1006 }) // the link drops before the echo
  // Below the 60 s limit. The attempts that never opened were given up after 8 s each (1 s, 11 s, 23 s); the one
  // started at 39 s is the one the client is waiting for: a socket given up on is ignored, as a browser never opens it.
  vi.advanceTimersByTime(40_000)
  const last = sockets.at(-1)!
  last.open()
  joined(last)
  const again = says(last)
  expect(again.length, 'resent').toBe(1)

  expect([again[0].t, again[0].c, again[0].s], 'same text, same id, same time').toEqual([
    first.t,
    first.c,
    first.s,
  ])

  random.mockRestore()
  vi.useRealTimers()
})

test('a message older than a minute is dropped and the app is told', () => {
  vi.useFakeTimers()
  const { client, undelivered } = start()
  sockets[0].open()
  joined(sockets[0])
  client.say('too late')
  sockets[0].onclose?.({ code: 1006 })
  vi.advanceTimersByTime(25_000) // first reconnect attempt (backoff 1 s + jitter) happens early; we are still offline
  sockets.at(-1)!.readyState = 3
  vi.advanceTimersByTime(60_000)
  const last = sockets.at(-1)!
  last.open()
  joined(last)
  expect(says(last), 'not resent').toEqual([])
  expect(undelivered).toEqual([1])
  vi.useRealTimers()
})

// Was a bug: a say refused ("slow down") stayed in the outbox; a reconnect long after reported it "not delivered".
test('a say the relay refused leaves the outbox: told as refused, not resent, not undelivered later', () => {
  vi.useFakeTimers()
  const { client, undelivered, refused } = start()
  sockets[0].open()
  joined(sockets[0])
  client.say('too fast')
  client.say('next one')
  sockets[0].receive({ type: 'error', message: 'slow down' }) // about the oldest say not echoed
  expect(refused).toEqual(['too fast'])

  const next = sockets[0].sent.at(-1)!
  sockets[0].receive({ type: 'msg', id: 1, c: JSON.parse(next).c }) // the second one is echoed
  sockets[0].onclose?.({ code: 1006 })
  vi.advanceTimersByTime(25_000)
  sockets.at(-1)!.readyState = 3
  vi.advanceTimersByTime(60_000)
  const last = sockets.at(-1)!
  last.open()
  joined(last)
  expect(says(last), 'nothing resent').toEqual([])
  expect(undelivered, 'nothing reported undelivered').toEqual([])
  vi.useRealTimers()
})

test('the echo of our last allowed say and the limit frame around it are no refusal', () => {
  const { client, limits, refused } = start()
  sockets[0].open()
  joined(sockets[0])
  const echo = (id: number) =>
    sockets[0].receive({ type: 'msg', id, c: JSON.parse(sockets[0].sent.at(-1)!).c, left: 0 })

  client.say('used up the room')
  echo(1)
  sockets[0].receive({ type: 'limit', message: 'room limit reached for today' }) // after the echo, to everyone
  client.say('used up my address')
  sockets[0].receive({ type: 'limit', message: 'daily limit for your address' }) // before the echo, to the sender
  echo(2)

  expect(limits).toEqual(['', 'room limit reached for today', 'daily limit for your address'])
  expect(refused).toEqual([])
})

test('a message id that is not a safe integer is ignored and does not silence the room', () => {
  const { got } = start()
  sockets[0].open()
  joined(sockets[0])
  const send = (id: unknown, text: string) =>
    sockets[0].receive({
      type: 'msg',
      id,
      c: keys.encrypt({ u: 9, n: 'Bob', t: text, c: Math.random(), s: 0 }),
    })
  send(1e300, 'bad id')
  send('7', 'string id')
  send(null, 'null id')
  send(1, 'first')
  send(2, 'second')
  expect(got).toEqual(['first', 'second'])
})

test('a daily limit is reported from joined, from a limit frame and from a refusal', () => {
  const { client, limits } = start()
  sockets[0].open()

  sockets[0].receive({
    type: 'joined',
    epoch: 'e1',
    members: 1,
    limit: 'room limit reached for today',
  })

  sockets[0].receive({ type: 'limit', message: 'daily limit for your address' })
  sockets[0].receive({ type: 'limit', message: 'something else' }) // not a known limit
  expect(client.say('x')).toBe(true)
  sockets[0].receive({ type: 'error', message: 'room limit reached for today' })

  expect(limits).toEqual([
    'room limit reached for today',
    'daily limit for your address',
    'room limit reached for today',
  ])
})
