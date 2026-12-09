// The relay client's life: reconnecting with backoff, giving up on a dead or silent socket, the "online" and
// "visibilitychange" shortcuts, and what close() promises (no new connection, no callback after it). A fake WebSocket
// and fake timers; only startRelay and its options are used. Run: bun run test from the repo root.
import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest'

const sockets: FakeWs[] = []

class FakeWs {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = 0
  sent: string[] = []
  closedByClient = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number; reason?: string }) => void) | null = null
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
  /** A frame from the relay. Like a browser, a socket that is not open delivers nothing. */
  receive(o: unknown) {
    if (this.readyState === 1) {
      this.onmessage?.({ data: JSON.stringify(o) })
    }
  }
  /** The close event (after close() or when the link drops). */
  drop(code = 1006) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

// window and document listeners, so that "online" and "visibilitychange" can be fired
const listeners = new Map<string, Set<() => void>>()
const listen = (prefix: string) => ({
  addEventListener: (type: string, fn: () => void) => {
    const set = listeners.get(prefix + type) ?? new Set()
    set.add(fn)
    listeners.set(prefix + type, set)
  },
  removeEventListener: (type: string, fn: () => void) =>
    void listeners.get(prefix + type)?.delete(fn),
})
const doc = { ...listen('doc:'), visibilityState: 'visible' }

const fire = (type: 'online' | 'visibilitychange') => {
  for (const fn of listeners.get(type === 'online' ? type : `doc:${type}`) ?? []) {
    fn()
  }
}

Object.assign(globalThis, {
  window: globalThis,
  WebSocket: FakeWs,
  location: { host: 'x', protocol: 'http:' },
  document: doc,
  ...listen(''),
})

Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })
const { startRelay } = await import('../src/features/room/api/relay')
const { deriveRoom, generateSecret } = await import('../src/features/room/model/crypto')

const keys = await deriveRoom(generateSecret(), 1000)
const silent = vi.spyOn(console, 'log').mockImplementation(() => {})
const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5) // no jitter: the backoff is exactly 1 s, 2 s, 4 s ...
  sockets.length = 0
  listeners.clear()
  doc.visibilityState = 'visible'
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.mocked(Math.random).mockRestore()
  silent.mockClear()
  quiet.mockClear()
})

type Client = ReturnType<typeof startRelay>

/** A client whose callbacks are all written to `log`; `hook` runs inside each callback (after it is logged). */
function start(url = 'ws://127.0.0.1:1', hook: (name: string, client: Client) => void = () => {}) {
  const log: string[] = []
  const client: Client = startRelay({
    url,
    keys,
    key: '',
    uid: 7,
    name: 'Ann',
    onMsg: m => note(`msg ${m.text}`),
    onReset: () => note('reset'),
    onMembers: n => note(`members ${n}`),
    onNotice: m => note(`notice ${m}`),
    onLimit: m => note(`limit ${m}`),
    onQuota: n => note(`quota ${n}`),
    onUndelivered: n => note(`undelivered ${n}`),
    onState: (ok, err, fatal) =>
      note(`state ${ok ? 'ok' : 'down'}${err ? ` "${err}"` : ''}${fatal ? ' fatal' : ''}`),
  })

  function note(s: string) {
    log.push(s)
    hook(s.split(' ')[0], client)
  }

  return { client, log }
}

const joined = (ws: FakeWs, members = 1) => ws.receive({ type: 'joined', epoch: 'e1', members })

const connect = (ws: FakeWs) => {
  ws.open()
  joined(ws)
}

const states = (log: string[]) => log.filter(l => l.startsWith('state'))

describe('reconnecting', () => {
  test('a dropped link is reported once and retried after 1 s, 2 s, 4 s ... capped at 30 s', () => {
    const { log } = start()
    connect(sockets[0])
    expect(states(log)).toEqual(['state ok'])
    sockets[0].drop()
    expect(states(log)).toEqual(['state ok', 'state down'])

    for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      const n = sockets.length
      vi.advanceTimersByTime(delay - 1)
      expect(sockets, `not before ${delay} ms`).toHaveLength(n)
      vi.advanceTimersByTime(1)
      expect(sockets, `after ${delay} ms`).toHaveLength(n + 1)
      sockets.at(-1)!.drop() // the relay is still unreachable
    }
  })

  test('a successful join resets the backoff', () => {
    start()
    connect(sockets[0])
    sockets[0].drop()
    vi.advanceTimersByTime(1000)
    sockets[1].drop()
    vi.advanceTimersByTime(2000)
    connect(sockets[2])
    sockets[2].drop()
    vi.advanceTimersByTime(1000)
    expect(sockets).toHaveLength(4)
  })

  test('a refusal before joining ("room is full") stays on screen while retrying and is cleared by a join', () => {
    const { log } = start()
    sockets[0].open()
    sockets[0].receive({ type: 'error', message: 'room is full' })
    expect(states(log)).toEqual(['state down "room is full"'])
    expect(sockets[0].closedByClient).toBe(true)
    sockets[0].drop(1000) // the close event of that socket reports nothing more
    vi.advanceTimersByTime(1000)
    sockets[1].drop()

    expect(states(log).at(-1), 'a plain drop keeps the last refusal').toBe(
      'state down "room is full"',
    )

    vi.advanceTimersByTime(2000)
    connect(sockets[2])
    sockets[2].drop()
    expect(states(log).slice(-2)).toEqual(['state ok', 'state down'])
  })

  test.each(['bad room code', 'access denied', 'update the app'])(
    'a refusal "%s" is fatal: reported once, no retries',
    message => {
      const { log } = start()
      sockets[0].open()
      sockets[0].receive({ type: 'error', message })
      vi.advanceTimersByTime(600_000)
      expect(states(log)).toEqual([`state down "${message}" fatal`])
      expect(sockets).toHaveLength(1)
      fire('online')
      expect(sockets).toHaveLength(1)
    },
  )

  test('the relay closing the socket with "denied" (4401) is fatal', () => {
    const { log } = start()
    sockets[0].drop(4401)
    vi.advanceTimersByTime(600_000)
    expect(states(log)).toEqual(['state down "access denied" fatal'])
    expect(sockets).toHaveLength(1)
  })

  test('an address the URL parser lets through but WebSocket refuses is fatal', () => {
    const real = globalThis.WebSocket

    Object.assign(globalThis, {
      WebSocket: function refuse() {
        throw new SyntaxError('bad port')
      },
    })

    const { log } = start()
    Object.assign(globalThis, { WebSocket: real })
    vi.advanceTimersByTime(600_000)
    expect(states(log)).toEqual(['state down "invalid server address" fatal'])
  })

  test('a socket that never opens is given up after 8 s and tried again', () => {
    const { log } = start()
    vi.advanceTimersByTime(7999)
    expect(states(log)).toEqual([])
    vi.advanceTimersByTime(1)
    expect(states(log)).toEqual(['state down'])
    expect(sockets[0].closedByClient).toBe(true)
    sockets[0].drop() // its late close event changes nothing
    expect(states(log)).toEqual(['state down'])
    vi.advanceTimersByTime(1000)
    expect(sockets).toHaveLength(2)
  })

  test('a link that leaves a ping unanswered for 15 s is dropped and tried again; any answer keeps it', () => {
    const { log } = start()
    connect(sockets[0])

    for (let i = 0; i < 12; i++) {
      vi.advanceTimersByTime(10_000)
      sockets[0].receive({ type: 'pong' })
    }

    expect(
      sockets[0].sent.filter(s => s.includes('ping')).length,
      'pinged every 10 s',
    ).toBeGreaterThan(5)

    expect(states(log)).toEqual(['state ok'])

    vi.advanceTimersByTime(30_000) // a ping goes out, no answer for 20 s
    expect(states(log)).toEqual(['state ok', 'state down'])
    expect(sockets[0].closedByClient).toBe(true)
    sockets[0].drop()
    expect(states(log), 'the dead socket closing later is not a second drop').toHaveLength(2)
    vi.advanceTimersByTime(1000)
    expect(sockets).toHaveLength(2)
  })

  test('"online" and the app becoming visible reconnect at once instead of waiting out the backoff', () => {
    start()
    sockets[0].drop()

    for (const delay of [1000, 2000, 4000]) {
      vi.advanceTimersByTime(delay)
      sockets.at(-1)!.drop()
    }

    expect(sockets).toHaveLength(4) // now waiting 8 s
    fire('online')
    expect(sockets).toHaveLength(5)
    fire('online')
    expect(sockets, 'a socket is already connecting: nothing more').toHaveLength(5)
    sockets[4].drop()
    vi.advanceTimersByTime(1000)
    expect(sockets, 'the backoff starts over').toHaveLength(6)

    sockets[5].drop()
    doc.visibilityState = 'hidden'
    fire('visibilitychange')
    expect(sockets).toHaveLength(6)
    doc.visibilityState = 'visible'
    fire('visibilitychange')
    expect(sockets).toHaveLength(7)
  })

  test('wake(): a ping on an open link, a reconnect now on a dropped one', () => {
    const { client } = start()
    connect(sockets[0])
    client.wake()
    expect(sockets[0].sent.at(-1)).toBe('{"type":"ping"}')
    sockets[0].drop()
    client.wake()
    expect(sockets).toHaveLength(2)
  })
})

describe('after close()', () => {
  test('the relay is told we leave; nothing is reported and nothing reconnects afterwards', () => {
    const { client, log } = start()
    connect(sockets[0])
    const before = log.length
    client.close()
    expect(sockets[0].sent.at(-1)).toBe('{"type":"leave"}')
    expect(sockets[0].closedByClient).toBe(true)

    sockets[0].receive({
      type: 'msg',
      id: 1,
      c: keys.encrypt({ u: 9, n: 'Bob', t: 'late', c: 1, s: 0 }),
    })

    sockets[0].drop(1000)
    vi.advanceTimersByTime(600_000)
    fire('online')
    fire('visibilitychange')
    client.wake()
    expect(log.slice(before)).toEqual([])
    expect(sockets).toHaveLength(1)
    expect(client.say('hello')).toBe(false)
  })

  test('closing while waiting to reconnect: no new connection, ever', () => {
    const { client, log } = start()
    connect(sockets[0])
    sockets[0].drop()
    client.close()
    const before = log.length
    vi.advanceTimersByTime(600_000)
    fire('online')
    expect(sockets).toHaveLength(1)
    expect(log.slice(before)).toEqual([])
  })

  test('closing while the socket is still connecting: its 8 s timeout reports nothing', () => {
    const { client, log } = start()
    client.close()
    vi.advanceTimersByTime(60_000)
    sockets[0].drop()
    expect(log).toEqual([])
    expect(sockets).toHaveLength(1)
  })

  // The "invalid server address" report waits for the next tick (the caller may still be assigning the client).
  it('closing right after an invalid address: its report is not delivered', () => {
    const { client, log } = start('not a url')
    client.close()
    vi.advanceTimersByTime(1000)
    expect(log).toEqual([])
  })

  // A fatal refusal is reported on the next tick too; close() before it cancels the report.
  it('closing before a fatal refusal is reported: the report is not delivered', () => {
    const { client, log } = start()
    sockets[0].open()
    sockets[0].receive({ type: 'error', message: 'access denied' })
    client.close()
    vi.advanceTimersByTime(1000)
    expect(log).toEqual([])
  })

  // The reconnect is planned before onState reports the drop, so a close() made inside onState cancels it (was a bug:
  // the timer was set after the report and outlived the close).
  it('closing from inside onState when the link drops: no reconnect afterwards', () => {
    const { log } = start(undefined, (name, client) => {
      if (name === 'state' && log.at(-1) === 'state down') {
        client.close()
      }
    })
    connect(sockets[0])
    sockets[0].drop()
    const before = log.length
    vi.advanceTimersByTime(60_000)
    sockets.at(-1)!.open()
    joined(sockets.at(-1)!)
    expect(sockets).toHaveLength(1)
    expect(log.slice(before)).toEqual([])
  })

  // Was a bug: the "joined" frame was handled to its end after a callback closed the client (onMembers, onLimit and
  // onState(true) still came).
  it('closing from inside a callback of the join: the callbacks that follow are not delivered', () => {
    const { log } = start(undefined, (name, client) => {
      if (name === 'reset') {
        client.close()
      }
    })
    connect(sockets[0])
    expect(log).toEqual(['reset'])
  })
})
