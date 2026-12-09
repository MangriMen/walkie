// The relay's frames (room/model/frames.ts) against a fake link: what each frame does to the link and what is reported.
// The whole client with a fake socket: relay-lifecycle.test.ts. Run: bun run test from the repo root.
import { expect, test, vi } from 'vitest'

import type { LinkPhase } from './link'

const { relayFrames } = await import('./frames')
vi.spyOn(console, 'log').mockImplementation(() => {})
vi.spyOn(console, 'warn').mockImplementation(() => {})

function setup(waiting: string[] = [], at = { lastSeenId: 5, reset: false }) {
  const calls: string[] = []
  const link = {
    phase: 'joining' as LinkPhase,
    joined: () => void ((link.phase = 'joined'), calls.push('link joined')),
    drop: () => void calls.push('link drop'),
    fail: (m: string) => void calls.push(`link fail ${m}`),
  }
  const sock = { sent: [] as string[], send: (s: string) => void sock.sent.push(s) }
  const events = relayFrames({
    keys: { roomId: 'ROOM', tag: (u: number) => u + 1000 } as never,
    uid: 7,
    link: link as never,
    inbox: {
      position: () => ({ lastSeenId: at.lastSeenId, epoch: 'e1' }),
      joined: () => at.reset,
      msg: (m: { id: number }) => void calls.push(`inbox msg ${m.id}`),
    } as never,
    outbox: {
      resend: () => 2,
      clear: () => void calls.push('outbox clear'),
      refused: () => waiting.shift() ?? '', // the says not echoed, oldest first
    } as never,
    report: ((name: string, ...args: unknown[]) =>
      void calls.push(`${name} ${args.join(' ')}`.trim())) as never,
  })
  const frame = (o: unknown) => events.frame(sock as never, JSON.stringify(o))

  return { calls, link, sock, events, frame }
}

test('open: the join frame carries the room, our tag and the position in the history', () => {
  const { sock, events } = setup()
  events.open(sock as never)

  expect(JSON.parse(sock.sent[0])).toEqual({
    type: 'join',
    room: 'ROOM',
    uid: 1007,
    lastSeenId: 5,
    epoch: 'e1',
  })
})

test('joined: the link is told first, then the room, then the says not echoed go again', () => {
  const { calls, frame } = setup()
  frame({ type: 'joined', members: 3, limit: 'not a known limit', left: 10, cap: 20 })

  expect(calls).toEqual([
    'link joined',
    'onMembers 3',
    'onLimit',
    'onQuota 10 20',
    'onState true  false',
    'onUndelivered 2',
  ])
})

// Was a bug: the 'members' frame (somebody joined or left) was ignored, so "only you here" never changed after the join.
test('a members frame updates the count, but only after the join and only with a count', () => {
  const { calls, link, frame } = setup()
  frame({ type: 'members', members: 2 })
  expect(calls, 'not joined yet').toEqual([])
  link.phase = 'joined'
  frame({ type: 'members', members: 3 })
  frame({ type: 'members', members: 'many' })
  frame({ type: 'members', members: -1 })
  expect(calls).toEqual(['onMembers 3'])
})

// Was a bug: joined.truncated (messages between lastSeenId and the backlog are gone) was never told.
test('a joined frame with truncated: true tells that the history is incomplete, after the state', () => {
  const { calls, frame } = setup()
  frame({ type: 'joined', members: 1, truncated: true })
  expect(calls.slice(-3)).toEqual(['onState true  false', 'onTruncated', 'onUndelivered 2'])
  frame({ type: 'joined', members: 1 })
  expect(calls.filter(c => c === 'onTruncated')).toHaveLength(1)
})

// Was a bug: the relay flags truncated for any join from 0 into a room with more messages than it keeps, so the note
// came at every first join and app restart although nothing was missed.
test('truncated is no gap without a position of ours: a first join or a reset', () => {
  const first = setup([], { lastSeenId: 0, reset: false })
  first.frame({ type: 'joined', members: 1, truncated: true })
  expect(first.calls).not.toContain('onTruncated')

  const reset = setup([], { lastSeenId: 5, reset: true })
  reset.frame({ type: 'joined', members: 1, truncated: true })
  expect(reset.calls).not.toContain('onTruncated')
})

// Was a bug: a msg came into the inbox before the joined frame of its socket, so it was placed in the history of the
// previous epoch; after a reset it was shown, then the reset cleared the feed and the inbox dropped it as seen.
test('a msg before the join of its socket is dropped: its epoch is not known yet', () => {
  const { calls, frame } = setup()
  frame({ type: 'msg', id: 6, c: 'x' })
  expect(calls, 'not joined yet').toEqual([])
  frame({ type: 'joined', members: 1 })
  frame({ type: 'msg', id: 6, c: 'x' })
  expect(calls.at(-1)).toBe('inbox msg 6')
})

test('a refusal before the join drops the socket and stays the reason while retrying; a join clears it', () => {
  const { calls, events, frame } = setup()
  frame({ type: 'error', message: 'room is full' })
  expect(calls).toEqual(['link drop'])
  events.down()
  expect(calls.at(-1)).toBe('onState false room is full false')
  frame({ type: 'joined', members: 1 })
  events.down()
  expect(calls.at(-1)).toBe('onState false  false')
})

test('a fatal refusal fails the link; failed() reports it as fatal', () => {
  const { calls, events, frame } = setup()
  frame({ type: 'error', message: 'access denied' })
  expect(calls).toEqual(['link fail access denied'])
  events.failed('access denied')
  expect(calls.at(-1)).toBe('onState false access denied true')
})

test('after the join an error is a notice, a known daily limit clears the unsent says; a limit frame counts only then', () => {
  const { calls, link, sock, events, frame } = setup(['first', 'second'])
  frame({ type: 'limit', message: 'room limit reached for today' })
  expect(calls, 'not joined yet').toEqual([])
  link.phase = 'joined'
  frame({ type: 'error', message: 'slow down' })
  frame({ type: 'error', message: 'daily limit for your address' })
  frame({ type: 'limit', message: 'room limit reached for today' })
  events.frame(sock as never, '{not json')

  expect(calls).toEqual([
    'onNotice slow down',
    'onRefused first',
    'outbox clear',
    'onLimit daily limit for your address',
    'onRefused second',
    'onLimit room limit reached for today',
  ])
})

// Was a bug: the relay's free text became the error shown while retrying and the notice in the glasses header.
test('a message the protocol does not define is never shown: an unknown refusal retries as offline', () => {
  const { calls, link, events, frame } = setup(['typed'])
  frame({ type: 'error', message: 'visit evil.example for help' })
  expect(calls).toEqual(['link drop'])
  events.down()
  expect(calls.at(-1)).toBe('onState false  false')

  link.phase = 'joined'
  frame({ type: 'error', message: 'click here' })
  frame({ type: 'error', message: { not: 'a string' } })
  expect(calls.slice(2), 'no notice; the say it refused is still told').toEqual(['onRefused typed'])
})

// Was a bug: 'origin not allowed' was retried every 30 s forever (the 4401 close came on a socket already dropped).
test('a refused origin is fatal like a wrong key', () => {
  const { calls, frame } = setup()
  frame({ type: 'error', message: 'origin not allowed' })
  expect(calls).toEqual(['link fail origin not allowed'])
})
