// AdmissionGate and the entry helpers: per-IP rate, rooms per IP, IPv6 by /64, wrong-key throttle, daily cap,
// relaxed limits with a valid key, subprotocol echo, origins. Run: bun relay-core/test/gate.test.ts
import { AdmissionGate, BLOCKED, KEY_FAILS_MAX, TRUSTED_FACTOR, WINDOW_MS } from '../src/gate.ts'
import {
  type Limits,
  CLOSE_BUSY,
  CLOSE_DENIED,
  DEFAULT_LIMITS,
  checkEntry,
  ipKey,
  keyCheck,
  commaList,
  pickProtocol,
} from '../src/protocol.ts'

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}
const T0 = Date.UTC(2026, 11, 7, 12)
const L: Limits = { ...DEFAULT_LIMITS, ipConnects10min: 3, ipRooms10min: 2, dailyConnectCap: 1e9 }
const R = (i: number) => String(i).padStart(26, 'R')

// per-IP connections
{
  const g = new AdmissionGate()
  const r = [1, 2, 3, 4].map(() => g.admit('1.2.3.4', R(1), T0, L))
  ok(
    r.slice(0, 3).every(x => x === null) && r[3]?.code === CLOSE_BUSY && r[3].message.startsWith('too many connections'),
    'per-IP connections: 4th of 3 refused',
  )
  ok(g.admit('1.2.3.5', R(1), T0, L) === null, 'another IP is not affected')
  ok(g.admit('1.2.3.4', R(1), T0 + WINDOW_MS + 1, L) === null, 'the window passes')
}

// rooms per IP
{
  const g = new AdmissionGate()
  ok(g.admit('9.9.9.9', R(1), T0, L) === null && g.admit('9.9.9.9', R(2), T0, L) === null, 'two rooms from one IP')
  ok(g.admit('9.9.9.9', R(3), T0, L)?.message.startsWith('too many rooms'), 'third room refused')
}

// IPv6 by /64
{
  ok(ipKey('2001:db8:1:2::1') === ipKey('2001:0db8:0001:0002:ffff:eeee:dddd:5'), 'one /64 -> one key')
  ok(ipKey('2001:db8:1:2::1') !== ipKey('2001:db8:1:3::1'), 'another /64 -> another key')
  ok(ipKey('2001:db8::1') === '2001:db8:0:0::/64' && ipKey('[::1]') === '0:0:0:0::/64', 'compressed and bracketed forms')
  ok(ipKey('::ffff:10.0.0.1') === '10.0.0.1' && ipKey('10.0.0.1') === '10.0.0.1', 'IPv4 (and IPv4-mapped) as is')
  const g = new AdmissionGate()
  for (let i = 1; i <= 3; i++) g.admit(`2001:db8:1:2::${i}`, R(1), T0, L)
  ok(
    g.admit('2001:db8:1:2:aaaa::9', R(1), T0, L)?.message.startsWith('too many connections'),
    'addresses of one /64 share the per-IP limit',
  )
  ok(g.admit('2001:db8:1:3::1', R(1), T0, L) === null, 'the next /64 is separate')
}

// wrong-key throttle
{
  const g = new AdmissionGate()
  const bad = Array.from({ length: KEY_FAILS_MAX }, () => g.admit('5.5.5.5', R(1), T0, L, 'bad'))
  ok(
    bad.every(r => r?.code === CLOSE_DENIED && r.message === 'access denied'),
    `${KEY_FAILS_MAX} wrong keys: access denied`,
  )
  const after = g.admit('5.5.5.5', R(1), T0, L, 'ok')
  ok(after?.code === CLOSE_BUSY && after.message === BLOCKED, 'then even the right key is refused (no oracle)')
  ok(g.admit('5.5.5.6', R(1), T0, L, 'ok') === null, 'another IP is not blocked')
  ok(g.admit('5.5.5.5', R(1), T0 + WINDOW_MS + 1, L, 'ok') === null, 'the block ends with the window')
  ok(g.total === 2, 'refused attempts do not count toward the daily cap')
}

// valid key relaxes per-IP limits
{
  const g = new AdmissionGate()
  let n = 0
  while (n < 100 && g.admit('7.7.7.7', R(1), T0, L, 'ok') === null) n++
  ok(n === L.ipConnects10min * TRUSTED_FACTOR, `with a valid key: ${TRUSTED_FACTOR}x connections per IP (${n})`)
}

// daily cap
{
  const g = new AdmissionGate()
  const cap: Limits = { ...L, dailyConnectCap: 2 }
  g.admit('1.1.1.1', R(1), T0, cap)
  g.admit('1.1.1.2', R(1), T0, cap)
  ok(g.admit('1.1.1.3', R(1), T0, cap)?.message.startsWith('relay is full'), 'daily cap for the whole relay')
  ok(g.admit('1.1.1.3', R(1), T0 + 86400000, cap) === null, 'the next UTC day starts again')
  const off: Limits = { ...L, dailyConnectCap: Infinity }
  const g2 = new AdmissionGate()
  ok(
    Array.from({ length: 50 }, (_, i) => g2.admit(`2.2.${i}.1`, R(1), T0, off)).every(r => r === null),
    'Infinity = no daily cap (Node default)',
  )
}

// entry checks
{
  ok(
    keyCheck(['walkie-v2'], undefined) === 'open' && keyCheck(['walkie-v2', 'k.x'], undefined) === 'open',
    'no relay key -> open',
  )
  ok(keyCheck(['walkie-v2', 'k.secret-secret-1'], 'secret-secret-1') === 'ok', 'right key -> ok')
  ok(
    keyCheck(['walkie-v2', 'k.wrong'], 'secret-secret-1') === 'bad' && keyCheck(['walkie-v2'], 'secret-secret-1') === 'bad',
    'wrong or missing key -> bad',
  )
  ok(pickProtocol(['k.secret', 'walkie-v2']) === 'walkie-v2', 'walkie-v2 is picked')
  ok(
    pickProtocol(['k.secret', 'walkie-v1']) === 'walkie-v1' && pickProtocol(['k.secret']) === undefined,
    'a k.* subprotocol is never echoed',
  )
  ok(pickProtocol(new Set(['walkie-v1', 'k.x'])) === 'walkie-v1', 'works on the Set that ws passes')
  ok(
    checkEntry(['walkie-v2'], 'bad')?.message === 'bad room code' && checkEntry(['x'], R(1))?.message === 'update the app',
    'room and protocol checks',
  )
  const origins = commaList(' https://a.example , https://b.example ')
  ok(checkEntry(['walkie-v2'], R(1), 'https://b.example', origins) === null, 'allowed origin passes')
  ok(
    checkEntry(['walkie-v2'], R(1), 'https://evil.example', origins)?.message === 'origin not allowed',
    'another origin is refused',
  )
  ok(
    checkEntry(['walkie-v2'], R(1), undefined, origins)?.message === 'origin not allowed',
    'no origin is refused when a list is set',
  )
  ok(checkEntry(['walkie-v2'], R(1), 'https://evil.example', commaList('')) === null, 'empty list = any origin')
}

console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
