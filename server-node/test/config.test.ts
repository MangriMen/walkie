// The environment of the Node relay: what it refuses to start with, and what the defaults are.
import { afterEach, expect, test, vi } from 'vitest'

import { loadConfig } from '../src/config.ts'

afterEach(() => vi.restoreAllMocks())

/** loadConfig calls process.exit on a bad configuration: turn that into a throw and keep the message. */
function load(env: Record<string, string>) {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})

  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`)
  }) as never)

  try {
    return { cfg: loadConfig(env as NodeJS.ProcessEnv), error: '' }
  } catch (e) {
    return { cfg: undefined, error: `${(e as Error).message}: ${err.mock.calls.flat().join(' ')}` }
  }
}

test('no key: this computer only', () => {
  expect(load({}).cfg?.host).toBe('127.0.0.1')
  expect(load({ HOST: 'localhost' }).cfg?.host).toBe('localhost')
})

test('no key and a network address: refuses to start, unless the relay is open on purpose', () => {
  const r = load({ HOST: '0.0.0.0' })
  expect(r.cfg).toBeUndefined()
  expect(r.error).toMatch(/exit 1.*RELAY_KEY/)
  expect(load({ HOST: '0.0.0.0', OPEN_RELAY: '1' }).cfg?.host).toBe('0.0.0.0')
})

test('a key goes on the network, and must be one the app can send', () => {
  const ok = load({ RELAY_KEY: 'abcdefghij0123456789' }).cfg
  expect(ok?.host).toBe('0.0.0.0')
  expect(ok?.key).toBe('abcdefghij0123456789')
  expect(load({ RELAY_KEY: 'short' }).error, 'too short').toMatch(/exit 1/)

  expect(
    load({ RELAY_KEY: 'has a space in it 0123456789' }).error,
    'characters a subprotocol cannot carry',
  ).toMatch(/exit 1/)
})

test('defaults and overrides', () => {
  const d = load({}).cfg!

  expect([d.port, d.ipSockets, d.limits.dailyConnectCap, d.limits.ipMsgsDay]).toEqual([
    8766,
    50,
    Infinity,
    Infinity,
  ])

  const o = load({
    PORT: '9000',
    IP_SOCKETS: '7',
    IP_MSGS_DAY: '100',
    DAILY_CONNECT_CAP: '500',
    TRUST_PROXY: '1',
  }).cfg!

  expect([o.port, o.ipSockets, o.limits.ipMsgsDay, o.limits.dailyConnectCap, o.proxies]).toEqual([
    9000,
    7,
    100,
    500,
    ['127.0.0.1', '::1'],
  ])

  expect(
    load({ IP_SOCKETS: 'lots' }).cfg?.ipSockets,
    'a bad number falls back to the default',
  ).toBe(50)

  expect(load({ IP_SOCKETS: '0' }).cfg?.ipSockets).toBe(50)
})
