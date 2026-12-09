// AdmissionGate and the entry helpers: per-IP rate, rooms per IP, IPv6 by /64, wrong-key throttle, daily cap,
// relaxed limits with a valid key, subprotocol echo, origins; per-IP message budget, bounded maps, snapshot and
// restore, shards. Run: bun run test from the repo root
import { expect, test } from 'vitest'

import { checkEntry, commaList, ipKey, keyCheck, pickProtocol } from '../src/entry.ts'
import {
  AdmissionGate,
  BLOCKED,
  BUDGET_SYNC,
  KEY_FAILS_MAX,
  MAX_TRACKED,
  MSG_STEP,
  TOTAL_STEP,
  TRUSTED_FACTOR,
  WINDOW_MS,
  gateShard,
  needsSync,
} from '../src/gate.ts'
import { type Limits, DEFAULT_LIMITS } from '../src/limits.ts'
import { CLOSE_BUSY, CLOSE_DENIED } from '../src/protocol.ts'

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
const T0 = Date.UTC(2026, 11, 7, 12)
const L: Limits = { ...DEFAULT_LIMITS, ipConnects10min: 3, ipRooms10min: 2, dailyConnectCap: 1e9 }
const R = (i: number) => String(i).padStart(26, 'R')

test('per-IP connections', () => {
  const g = new AdmissionGate()
  const r = [1, 2, 3, 4].map(() => g.admit('1.2.3.4', R(1), T0, L))

  ok(
    r.slice(0, 3).every(x => x === null) &&
      r[3]?.code === CLOSE_BUSY &&
      r[3].message.startsWith('too many connections'),
    'per-IP connections: 4th of 3 refused',
  )

  ok(g.admit('1.2.3.5', R(1), T0, L) === null, 'another IP is not affected')
  ok(g.admit('1.2.3.4', R(1), T0 + WINDOW_MS + 1, L) === null, 'the window passes')
})

test('rooms per IP', () => {
  const g = new AdmissionGate()

  ok(
    g.admit('9.9.9.9', R(1), T0, L) === null && g.admit('9.9.9.9', R(2), T0, L) === null,
    'two rooms from one IP',
  )

  ok(g.admit('9.9.9.9', R(3), T0, L)?.message.startsWith('too many rooms'), 'third room refused')
})

test('IPv6 by /64', () => {
  ok(
    ipKey('2001:db8:1:2::1') === ipKey('2001:0db8:0001:0002:ffff:eeee:dddd:5'),
    'one /64 -> one key',
  )

  ok(ipKey('2001:db8:1:2::1') !== ipKey('2001:db8:1:3::1'), 'another /64 -> another key')

  ok(
    ipKey('2001:db8::1') === '2001:db8:0:0::/64' && ipKey('[::1]') === '0:0:0:0::/64',
    'compressed and bracketed forms',
  )

  ok(
    ipKey('::ffff:10.0.0.1') === '10.0.0.1' && ipKey('10.0.0.1') === '10.0.0.1',
    'IPv4 (and IPv4-mapped) as is',
  )

  const g = new AdmissionGate()

  for (let i = 1; i <= 3; i++) {
    g.admit(`2001:db8:1:2::${i}`, R(1), T0, L)
  }

  ok(
    g.admit('2001:db8:1:2:aaaa::9', R(1), T0, L)?.message.startsWith('too many connections'),
    'addresses of one /64 share the per-IP limit',
  )

  ok(g.admit('2001:db8:1:3::1', R(1), T0, L) === null, 'the next /64 is separate')
})

test('wrong-key throttle', () => {
  const g = new AdmissionGate()
  const bad = Array.from({ length: KEY_FAILS_MAX }, () => g.admit('5.5.5.5', R(1), T0, L, 'bad'))

  ok(
    bad.every(r => r?.code === CLOSE_DENIED && r.message === 'access denied'),
    `${KEY_FAILS_MAX} wrong keys: access denied`,
  )

  const after = g.admit('5.5.5.5', R(1), T0, L, 'ok')

  ok(
    after?.code === CLOSE_BUSY && after.message === BLOCKED,
    'then even the right key is refused (no oracle)',
  )

  ok(g.admit('5.5.5.6', R(1), T0, L, 'ok') === null, 'another IP is not blocked')

  ok(
    g.admit('5.5.5.5', R(1), T0 + WINDOW_MS + 1, L, 'ok') === null,
    'the block ends with the window',
  )

  ok(g.total === 2, 'refused attempts do not count toward the daily cap')
})

test('valid key relaxes per-IP limits', () => {
  const g = new AdmissionGate()
  let n = 0

  while (n < 100 && g.admit('7.7.7.7', R(1), T0, L, 'ok') === null) {
    n++
  }

  ok(
    n === L.ipConnects10min * TRUSTED_FACTOR,
    `with a valid key: ${TRUSTED_FACTOR}x connections per IP (${n})`,
  )
})

test('daily cap', () => {
  const g = new AdmissionGate()
  const cap: Limits = { ...L, dailyConnectCap: 2 }
  g.admit('1.1.1.1', R(1), T0, cap)
  g.admit('1.1.1.2', R(1), T0, cap)

  ok(
    g.admit('1.1.1.3', R(1), T0, cap)?.message.startsWith('relay is full'),
    'daily cap for the whole relay',
  )

  ok(g.admit('1.1.1.3', R(1), T0 + 86400000, cap) === null, 'the next UTC day starts again')
  const off: Limits = { ...L, dailyConnectCap: Infinity }
  const g2 = new AdmissionGate()

  ok(
    Array.from({ length: 50 }, (_, i) => g2.admit(`2.2.${i}.1`, R(1), T0, off)).every(
      r => r === null,
    ),
    'Infinity = no daily cap (Node default)',
  )
})

test('per-IP daily message budget', () => {
  const B: Limits = { ...L, ipMsgsDay: 50 }
  const g = new AdmissionGate()

  ok(
    g.msgsLeft('3.3.3.3', T0, B) === 50 &&
      g.msgsLeft('3.3.3.3', T0, B, 'ok') === 50 * TRUSTED_FACTOR,
    'budget, x4 with a key',
  )

  ok(
    g.spend('3.3.3.3', 20, T0, B) === 30 && g.spend('3.3.3.3', 30, T0, B) === 0,
    'spend returns what is left',
  )

  ok(
    g.spend('3.3.3.3', 5, T0, B) === -5 &&
      g.msgsLeft('3.3.3.3', T0, B, 'ok') === 50 * TRUSTED_FACTOR - 55,
    'over the budget',
  )

  ok(g.msgsLeft('3.3.3.4', T0, B) === 50, 'another IP has its own budget')
  g.spend('2001:db8:5:5::1', 10, T0, B)
  ok(g.msgsLeft('2001:db8:5:5:ffff::2', T0, B) === 40, 'IPv6: one budget per /64')
  ok(g.msgsLeft('3.3.3.3', T0 + 86400000, B) === 50, 'the next UTC day starts again')

  ok(
    g.admit('3.3.3.3', R(1), T0 + 86400000, B) === null,
    'an IP over its message budget can still connect (and read)',
  )
})

test("needsSync: when a room reports a socket's messages to the Gate", () => {
  ok(!needsSync({ joined: true, uid: 1, tokens: 1, at: 0 }), 'no budget -> never')

  ok(
    !needsSync({ joined: true, uid: 1, tokens: 1, at: 0, left: 10, pend: BUDGET_SYNC - 1 }),
    'below the batch -> not yet',
  )

  ok(
    needsSync({ joined: true, uid: 1, tokens: 1, at: 0, left: 10, pend: BUDGET_SYNC }),
    'a full batch -> now',
  )

  ok(
    needsSync({ joined: true, uid: 1, tokens: 1, at: 0, left: 0, pend: 1 }),
    'the known budget is spent -> now',
  )

  ok(
    !needsSync({ joined: true, uid: 1, tokens: 1, at: 0, left: 0, pend: 0 }),
    'nothing pending -> never',
  )
})

test('maps stay bounded', () => {
  const g = new AdmissionGate()
  const B: Limits = { ...L, ipMsgsDay: 1e9 }

  for (let i = 0; i < MAX_TRACKED * 2; i++) {
    const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`
    g.admit(ip, R(1), T0, B)
    g.spend(ip, i === 7 ? MSG_STEP * 3 : 1, T0, B)

    for (let f = 0; f < KEY_FAILS_MAX; f++) {
      g.admit(ip, R(1), T0, B, 'bad')
    }
  }

  const sizes = ['ips', 'msgs', 'blocked'].map(
    m => (g as unknown as Record<string, Map<string, unknown>>)[m].size,
  )

  ok(
    sizes.every(n => n <= MAX_TRACKED + 1),
    `windows, message counts and blocks stay at most ${MAX_TRACKED} (${sizes})`,
  )

  ok(
    g.msgsLeft('10.0.0.7', T0, B) === 1e9 - MSG_STEP * 3,
    'a heavy sender is kept when light ones are dropped',
  )
})

test('snapshot / restore (what the Cloudflare Gate persists)', () => {
  const B: Limits = { ...L, ipMsgsDay: 1000 }
  const g = new AdmissionGate()
  ok(!g.dirty, 'nothing to save at first')

  for (let i = 0; i < TOTAL_STEP - 1; i++) {
    g.admit(`4.4.${i}.1`, R(1), T0, B)
  }

  ok(!g.dirty, 'no save before a step of connections')
  g.admit('4.4.99.1', R(1), T0, B)
  ok(g.dirty, `a save every ${TOTAL_STEP} connections`)
  g.dirty = false
  g.spend('6.6.6.6', MSG_STEP - 1, T0, B)
  g.spend('6.6.6.7', 5, T0, B)
  ok(!g.dirty, 'no save below a step of messages')
  g.spend('6.6.6.6', 2, T0, B)
  ok(g.dirty, `a save when an IP crosses ${MSG_STEP} messages`)
  g.dirty = false

  for (let f = 0; f < KEY_FAILS_MAX; f++) {
    g.admit('8.8.8.8', R(1), T0, B, 'bad')
  }

  ok(g.dirty, 'a save when an IP gets blocked')
  const snap = JSON.parse(JSON.stringify(g.snapshot(T0 + 1000)))

  ok(
    snap.msgs.length === 1 && snap.msgs[0][1] === MSG_STEP + 1,
    'only heavy senders are stored, exact',
  )

  const r = new AdmissionGate()
  r.restore(snap, T0 + 2000)
  ok(r.total === TOTAL_STEP && r.day === g.day, 'the daily total survives a reload')
  ok(r.msgsLeft('6.6.6.6', T0 + 2000, B) === 1000 - MSG_STEP - 1, 'a heavy sender keeps its count')

  ok(
    r.msgsLeft('6.6.6.7', T0 + 2000, B) === 1000,
    'a light sender may be forgotten (less than one step)',
  )

  ok(r.admit('8.8.8.8', R(1), T0 + 2000, B, 'ok')?.message === BLOCKED, 'a block survives a reload')

  ok(
    r.admit('8.8.8.8', R(1), T0 + WINDOW_MS + 1, B, 'ok') === null,
    'and still ends with its window',
  )

  const next = new AdmissionGate()
  next.restore(snap, T0 + 86400000)

  ok(
    next.total === 0 && next.msgsLeft('6.6.6.6', T0 + 86400000, B) === 1000,
    'yesterday is not restored',
  )

  const legacy = new AdmissionGate()
  legacy.restore({ day: '', total: 0 } as never, T0)
  ok(legacy.admit('1.1.1.1', R(1), T0, B) === null, 'a partial state does not break the gate')
})

test('shards: an IP always on one shard, IPs spread over all of them', () => {
  const counts = Array.from({ length: 8 }, () => 0)

  for (let i = 0; i < 4000; i++) {
    counts[gateShard(`${i & 255}.${(i * 7) & 255}.${i >> 8}.1`, 8)]++
  }

  ok(
    counts.every(n => n > 350 && n < 650),
    `IPs spread over 8 shards (${counts})`,
  )

  ok(
    gateShard('2001:db8:1:2::1', 8) === gateShard('2001:db8:1:2:ffff::9', 8),
    'one /64 -> one shard',
  )

  ok(
    ipKey(ipKey('2001:db8:1:2::1')) === ipKey('2001:db8:1:2::1') &&
      ipKey(ipKey('1.2.3.4')) === '1.2.3.4',
    'ipKey is idempotent',
  )
})

test('entry checks', () => {
  ok(
    keyCheck(['walkie-v2'], undefined) === 'open' &&
      keyCheck(['walkie-v2', 'k.x'], undefined) === 'open',
    'no relay key -> open',
  )

  ok(keyCheck(['walkie-v2', 'k.secret-secret-1'], 'secret-secret-1') === 'ok', 'right key -> ok')

  ok(
    keyCheck(['walkie-v2', 'k.wrong'], 'secret-secret-1') === 'bad' &&
      keyCheck(['walkie-v2'], 'secret-secret-1') === 'bad',
    'wrong or missing key -> bad',
  )

  ok(pickProtocol(['k.secret', 'walkie-v2']) === 'walkie-v2', 'walkie-v2 is picked')

  ok(
    pickProtocol(['k.secret', 'walkie-v1']) === 'walkie-v1' &&
      pickProtocol(['k.secret']) === undefined,
    'a k.* subprotocol is never echoed',
  )

  ok(pickProtocol(new Set(['walkie-v1', 'k.x'])) === 'walkie-v1', 'works on the Set that ws passes')

  ok(
    checkEntry(['walkie-v2'], 'bad')?.message === 'bad room code' &&
      checkEntry(['x'], R(1))?.message === 'update the app',
    'room and protocol checks',
  )

  const origins = commaList(' https://a.example , https://b.example ')

  ok(
    checkEntry(['walkie-v2'], R(1), 'https://b.example', origins) === null,
    'allowed origin passes',
  )

  ok(
    checkEntry(['walkie-v2'], R(1), 'https://evil.example', origins)?.message ===
      'origin not allowed',
    'another origin is refused',
  )

  ok(
    checkEntry(['walkie-v2'], R(1), undefined, origins)?.message === 'origin not allowed',
    'no origin is refused when a list is set',
  )

  ok(
    checkEntry(['walkie-v2'], R(1), 'https://evil.example', commaList('')) === null,
    'empty list = any origin',
  )
})
