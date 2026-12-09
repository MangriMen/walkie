// handleFrame with the in-memory store: join/say/leave, token bucket across joins, strikes, room full, daily limit,
// duplicate cid across a reconnect, truncated backlog, per-IP budget in the connection state.
// Run: bun run test from the repo root
import { expect, test } from 'vitest'

import { AdmissionGate, BUDGET_SYNC, needsSync } from '../src/gate.ts'
import { type Limits, DEFAULT_LIMITS, STRIKES_MAX, utcDay } from '../src/limits.ts'
import { type DayCount, MemoryStore } from '../src/memoryStore.ts'
import { type Att, CLOSE_BUSY, IP_DAY_LIMIT } from '../src/protocol.ts'
import { type Result, handleFrame, newAtt } from '../src/room.ts'

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()

const ROOM = 'A'.repeat(26)
const C = Buffer.alloc(40).fill(7).toString('base64') // a payload that passes the shape check
const T0 = Date.UTC(2026, 11, 7, 12)
const frame = (o: object) => JSON.stringify(o)
const type = (r: Result, t: string) =>
  r.self.find(m => (m as { type: string }).type === t) as Record<string, unknown> | undefined
const msgOf = (r: Result, t: string) => (type(r, t) as { message?: string } | undefined)?.message

function conn(
  store: MemoryStore,
  limits: Limits = DEFAULT_LIMITS,
  now = T0,
  extra: Partial<Att> = {},
) {
  let att: Att = { ...newAtt(limits, now), ...extra }
  const c = {
    set att(a: Att) {
      att = a
    },
    others: 0,
    now,
    get att() {
      return att
    },
    send(o: object | string): Result {
      const r = handleFrame(typeof o === 'string' ? o : frame(o), att, {
        store,
        room: ROOM,
        others: c.others,
        limits,
        now: c.now,
      })
      att = r.att

      return r
    },
  }

  return c
}

test('join, say, leave', () => {
  const store = new MemoryStore(100)
  const a = conn(store)
  const j = a.send({ type: 'join', room: ROOM.toLowerCase(), uid: 7 })
  const joined = type(j, 'joined')

  ok(
    j.joined && joined?.room === ROOM && joined.members === 1 && !('truncated' in joined),
    'join -> joined, members 1, no truncated',
  )

  ok(a.att.joined && a.att.uid === 7, 'join sets joined and uid')

  ok(
    (j.others?.[0] as { type?: string } | undefined)?.type === 'members',
    'join tells the others the new member count',
  )

  const s = a.send({ type: 'say', c: C, cid: 1 })

  ok(
    s.all.length === 1 &&
      (s.all[0] as { id: number; uid: number }).id === 1 &&
      (s.all[0] as { uid: number }).uid === 7,
    'say goes to everybody with id and uid',
  )

  ok(
    msgOf(a.send({ type: 'say', c: 'short' }), 'error') === 'bad message',
    'a payload too short is refused',
  )

  const b = conn(store)
  b.others = 1
  const bj = b.send({ type: 'join', room: ROOM, uid: 8 })

  ok(
    type(bj, 'joined')?.members === 2 && bj.self.length === 2,
    'second member: members 2 and the backlog',
  )

  a.others = 1
  const l = a.send({ type: 'leave' })

  ok(
    l.left && !a.att.joined && (l.others?.[0] as { members?: number } | undefined)?.members === 1,
    'leave: left, members to the others',
  )

  ok(
    msgOf(a.send({ type: 'join', room: 'B'.repeat(26) }), 'error') === 'bad room code',
    'join for another room is refused',
  )
})

test('tokens are kept across join: leave + join cannot refill the burst', () => {
  const store = new MemoryStore(100)
  const a = conn(store)
  a.send({ type: 'join', room: ROOM, uid: 1 }) // 1
  a.send({ type: 'leave' }) // 2
  a.send({ type: 'join', room: ROOM, uid: 1 }) // 3
  a.send({ type: 'leave' }) // 4
  a.send({ type: 'join', room: ROOM, uid: 1 }) // 5 = sayBurst

  ok(
    msgOf(a.send({ type: 'say', c: C, cid: 1 }), 'error') === 'slow down',
    'join/leave cycles spend the burst, the next say is slowed down',
  )

  a.now += 1000 // 2 tokens back
  ok(a.send({ type: 'say', c: C, cid: 2 }).all.length === 1, 'tokens come back with time')
})

test('junk frames cost tokens; STRIKES_MAX refusals close the socket; pings are free', () => {
  const a = conn(new MemoryStore(100))

  ok(
    Array.from({ length: 50 }, () => a.send('{"type":"ping"}')).every(r => r.self.length === 1) &&
      a.att.tokens === DEFAULT_LIMITS.sayBurst,
    'pings get pongs and cost nothing',
  )

  for (let i = 0; i < DEFAULT_LIMITS.sayBurst; i++) {
    a.send('junk')
  }

  let closed: Result['close']
  let n = 0

  while (!closed && n < 100) {
    closed = a.send({ type: 'nope' }).close
    n++
  }

  ok(
    n === STRIKES_MAX && closed?.code === CLOSE_BUSY,
    `after ${STRIKES_MAX} refusals the socket is closed (${n})`,
  )
})

test('room full', () => {
  const a = conn(new MemoryStore(100))
  a.others = DEFAULT_LIMITS.maxRoomUsers
  const r = a.send({ type: 'join', room: ROOM, uid: 1 })
  ok(msgOf(r, 'error') === 'room is full' && !a.att.joined, 'room full: refused, not joined')
})

test('daily limit, and it survives a wiped room (the Node adapter keeps the counter outside the store)', () => {
  const limits: Limits = { ...DEFAULT_LIMITS, maxRoomMsgsDay: 2, sayBurst: 100 }
  const count: DayCount = { day: '', n: 0 }
  const a = conn(new MemoryStore(100, count), limits)
  a.send({ type: 'join', room: ROOM, uid: 1 })
  a.send({ type: 'say', c: C })
  a.send({ type: 'say', c: C })

  ok(
    msgOf(a.send({ type: 'say', c: C }), 'error') === 'room limit reached for today',
    'daily limit per room',
  )

  const b = conn(new MemoryStore(100, count), limits) // the room was wiped and created again
  b.send({ type: 'join', room: ROOM, uid: 1 })

  ok(
    msgOf(b.send({ type: 'say', c: C }), 'error') === 'room limit reached for today',
    'the daily count survives a wipe',
  )

  const c = conn(new MemoryStore(100, count), limits, T0 + 86400000)
  c.send({ type: 'join', room: ROOM, uid: 1 })
  ok(c.send({ type: 'say', c: C }).all.length === 1, 'a new UTC day starts from zero')
})

test('a resend with the same uid + cid after a reconnect is dropped', () => {
  const store = new MemoryStore(100)
  const a = conn(store)
  a.send({ type: 'join', room: ROOM, uid: 5 })
  ok(a.send({ type: 'say', c: C, cid: 42 }).all.length === 1, 'first say with cid 42 is stored')
  const again = conn(store) // the same client on a new socket
  again.send({ type: 'join', room: ROOM, uid: 5 })
  const r = again.send({ type: 'say', c: C, cid: 42 })
  ok(r.all.length === 0 && r.self.length === 0, 'the resend after a reconnect is dropped silently')
  const other = conn(store)
  other.send({ type: 'join', room: ROOM, uid: 6 })

  ok(
    other.send({ type: 'say', c: C, cid: 42 }).all.length === 1,
    'the same cid from another sender is a new message',
  )
})

test('truncated: the backlog does not reach back to lastSeenId', () => {
  const limits: Limits = { ...DEFAULT_LIMITS, history: 3, sayBurst: 100 }
  const store = new MemoryStore(3)
  const w = conn(store, limits)
  const epoch = type(w.send({ type: 'join', room: ROOM, uid: 1 }), 'joined')?.epoch

  for (let i = 0; i < 10; i++) {
    w.send({ type: 'say', c: C })
  }

  const join = (lastSeenId: number, e = epoch) =>
    conn(store, limits).send({ type: 'join', room: ROOM, uid: 2, lastSeenId, epoch: e })
  const old = join(2)

  ok(
    type(old, 'joined')?.truncated === true && old.self.length === 4,
    'lastSeenId older than the backlog -> truncated: true',
  )

  ok(
    !('truncated' in type(join(7), 'joined')!),
    'lastSeenId right before the backlog -> no truncated',
  )

  ok(
    !('truncated' in type(join(10), 'joined')!) && join(10).self.length === 1,
    'up to date -> no backlog, no truncated',
  )

  ok(
    type(join(5, 'other'), 'joined')?.truncated === true,
    'another epoch counts as lastSeenId 0 -> truncated',
  )
})

test('per-IP budget: the core spends `left` and counts `pend`; the adapter syncs with the Gate', () => {
  const limits: Limits = { ...DEFAULT_LIMITS, sayBurst: 1000, ipMsgsDay: 3 }
  const day = utcDay(T0)
  const a = conn(new MemoryStore(100), limits, T0, { left: 2, pend: 0, day })
  a.send({ type: 'join', room: ROOM, uid: 1 })

  ok(
    a.send({ type: 'say', c: C }).all.length === 1 && a.att.left === 1 && a.att.pend === 1,
    'a say spends left, counts pend',
  )

  a.send({ type: 'say', c: C })
  const r = a.send({ type: 'say', c: C })

  ok(
    msgOf(r, 'error') === IP_DAY_LIMIT && !r.close && r.all.length === 0,
    'budget spent: refused with a reason, socket stays',
  )

  ok(a.att.pend === 2, 'a refused say is not counted')
  a.send({ type: 'say', c: C, cid: 1 })
  ok(a.att.pend === 2, 'still refused')
  const tomorrow = conn(new MemoryStore(100), limits, T0 + 86400000, { left: 0, pend: 0, day })
  tomorrow.send({ type: 'join', room: ROOM, uid: 1 })
  const t = tomorrow.send({ type: 'say', c: C })

  ok(
    t.all.length === 1 && tomorrow.att.left === 0 && needsSync(tomorrow.att),
    'a new UTC day: the say passes, left 0 asks the adapter for the new budget',
  )

  const none = conn(new MemoryStore(100), limits)
  none.send({ type: 'join', room: ROOM, uid: 1 })
  none.send({ type: 'say', c: C })

  ok(
    none.att.left === undefined && none.att.pend === undefined,
    'no budget in the state -> not counted',
  )

  // two sockets of one IP in different rooms, syncing like the Cloudflare room does: the overshoot stays small
  const g = new AdmissionGate()
  const L2: Limits = { ...limits, ipMsgsDay: 50 }
  const socks = [0, 1].map(() => {
    const s = conn(new MemoryStore(100), L2, T0, {
      left: g.msgsLeft('1.1.1.1', T0, L2),
      pend: 0,
      day,
    })
    s.send({ type: 'join', room: ROOM, uid: 1 })

    return s
  })
  let sent = 0

  for (let i = 0; i < 200; i++) {
    const s = socks[i % 2]

    if (s.send({ type: 'say', c: C }).all.length) {
      sent++
    }

    if (needsSync(s.att)) {
      s.att = { ...s.att, left: g.spend('1.1.1.1', s.att.pend ?? 0, T0, L2), pend: 0 }
    }
  }

  ok(
    sent >= 50 && sent <= 50 + 2 * BUDGET_SYNC,
    `two sockets of one IP: ${sent} sent of a budget of 50 (+ at most a batch each)`,
  )
})

test('a reached limit is announced: with the last message, and in joined', () => {
  const limits: Limits = { ...DEFAULT_LIMITS, maxRoomMsgsDay: 2, sayBurst: 100 }
  const store = new MemoryStore(100)
  const a = conn(store, limits)
  a.send({ type: 'join', room: ROOM, uid: 1 })

  ok(
    !a.send({ type: 'say', c: C }).all.some(m => (m as { type: string }).type === 'limit'),
    'no limit frame before the budget is used up',
  )

  const last = a.send({ type: 'say', c: C })
  const limitFrame = last.all.find(m => (m as { type: string }).type === 'limit') as
    | { message?: string }
    | undefined

  ok(
    limitFrame?.message === 'room limit reached for today',
    'the message that used the budget up says so, to everyone',
  )

  const late = conn(store, limits)

  ok(
    type(late.send({ type: 'join', room: ROOM, uid: 2 }), 'joined')?.limit ===
      'room limit reached for today',
    'joined carries the limit',
  )

  const fresh = conn(new MemoryStore(100), limits)

  ok(
    type(fresh.send({ type: 'join', room: ROOM, uid: 3 }), 'joined')?.limit === undefined,
    'no limit, no field',
  )
})

test("the sender's own address budget is announced to the sender only", () => {
  const limits: Limits = { ...DEFAULT_LIMITS, sayBurst: 100 }
  const a = conn(new MemoryStore(100), limits, T0, { left: 1, day: utcDay(T0) })
  a.send({ type: 'join', room: ROOM, uid: 1 })
  const r = a.send({ type: 'say', c: C })

  ok(
    r.self.some(m => (m as { type: string }).type === 'limit'),
    'self gets the limit frame',
  )

  ok(!r.all.some(m => (m as { type: string }).type === 'limit'), 'the others do not')
})

test('joined and live messages tell how many the room can still take today', () => {
  const store = new MemoryStore(100)
  const L: Limits = { ...DEFAULT_LIMITS, maxRoomMsgsDay: 3, sayBurst: 100 }
  const a = conn(store, L)
  const j = type(a.send({ type: 'join', room: ROOM, uid: 1 }), 'joined')
  ok(j?.left === 3 && j.cap === 3, 'joined: left = cap on a fresh day')
  const live = (r: Result) => (r.all[0] as { left?: number }).left
  ok(live(a.send({ type: 'say', c: C, cid: 1 })) === 2, 'a live message carries what is left')
  ok(live(a.send({ type: 'say', c: C, cid: 2 })) === 1, '... counting down')
  const b = conn(store, L)
  b.others = 1
  const bj = b.send({ type: 'join', room: ROOM, uid: 2 })
  ok(type(bj, 'joined')?.left === 1, 'a later join sees the same count')
  ok(!('left' in (bj.self[1] as object)), 'the backlog carries none')
  ok(live(a.send({ type: 'say', c: C, cid: 3 })) === 0, 'the last message leaves 0')
})
