// The ping of the relay link (room/model/ping.ts) on its own: a fake socket and fake timers. Run: bun run test from the repo root.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

Object.assign(globalThis, { window: globalThis, WebSocket: { OPEN: 1 } })
const { startPing } = await import('../src/features/room/model/ping')

/** A socket that only counts its pings. */
const fakeSocket = (readyState = 1) => ({
  readyState,
  sent: [] as string[],
  send(s: string) {
    this.sent.push(s)
  },
})

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup(readyState = 1) {
  const sock = fakeSocket(readyState)
  const dead: unknown[] = []
  const ping = startPing(
    () => sock as unknown as WebSocket,
    s => void dead.push(s),
  )

  return { sock, dead, ping }
}

test('a ping every 10 s while each is answered', () => {
  const { sock, dead, ping } = setup()

  for (let i = 0; i < 5; i++) {
    vi.advanceTimersByTime(10_000)
    ping.answered()
  }

  expect(sock.sent).toEqual(Array(5).fill('{"type":"ping"}'))
  expect(dead).toEqual([])
  ping.stop()
})

test('a ping unanswered for more than 15 s gives the socket up; one outstanding ping is not sent again', () => {
  const { sock, dead, ping } = setup()
  vi.advanceTimersByTime(10_000) // the ping goes out
  vi.advanceTimersByTime(10_000) // 10 s unanswered: not yet
  expect(dead).toEqual([])
  expect(sock.sent).toHaveLength(1)
  vi.advanceTimersByTime(10_000) // 20 s
  expect(dead).toEqual([sock])
  ping.stop()
})

test('a tick that comes late (timers throttled, the phone asleep) is not judged', () => {
  const { dead, ping } = setup()
  vi.advanceTimersByTime(10_000) // the ping goes out
  vi.setSystemTime(Date.now() + 60_000) // the clock jumps, the timer fires late
  vi.advanceTimersByTime(10_000)
  expect(dead, 'the pong may not have been processed yet').toEqual([])
  vi.advanceTimersByTime(10_000) // on time again, still unanswered
  expect(dead).toHaveLength(1)
  ping.stop()
})

test('send() pings at once; a socket that is not open is not pinged; stop() ends the ticks', () => {
  const { sock, ping } = setup(0)
  vi.advanceTimersByTime(30_000)
  expect(sock.sent).toEqual([])
  ping.send(sock as unknown as WebSocket)
  expect(sock.sent).toHaveLength(1)
  ping.stop()
  sock.readyState = 1
  vi.advanceTimersByTime(60_000)
  expect(sock.sent).toHaveLength(1)
})
