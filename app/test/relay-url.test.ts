// The server address the user typed -> the URL the app connects to. ws:// vs wss:// decides whether the access key
// (a subprotocol) travels in clear text. Run: bun run test from the repo root.
import { expect, test } from 'vitest'
import { KEY_RE } from 'walkie-relay-core/protocol'

Object.assign(globalThis, { location: { host: 'page.example:5173', protocol: 'http:' } })
const { checkRelayUrl, relayUrl } = await import('../src/features/room/api/relay')
const { KEY_MAX } = await import('../src/features/room/model/roomForm')

test('an empty field uses the default: /relay on the page host', () => {
  expect(relayUrl('')).toBe('ws://page.example:5173/relay')
  expect(relayUrl('   ')).toBe('ws://page.example:5173/relay')
})

test('plain ws:// only for hosts that look like a local network', () => {
  for (const lan of [
    '192.168.1.5:8766',
    '10.0.0.2',
    'localhost:8766',
    'mybox.local',
    'mybox.local:9000',
    '127.0.0.1:8766',
    '127.1.2.3',
    '172.16.0.1:8766',
    '172.31.255.254',
    '169.254.10.20',
    'MyBox.Local',
    '[::1]:8766',
  ]) {
    expect(relayUrl(lan), lan).toBe(`ws://${lan}`)
  }
})

// Was a bug: any IPv4 literal got ws://, so the access key and the room id crossed the internet in clear text.
test('a public IP address is not a local network: wss://', () => {
  for (const pub of [
    '8.8.8.8',
    '203.0.113.7:8766',
    '172.15.0.1',
    '172.32.0.1',
    '192.169.1.1',
    '100.64.0.1',
    '11.0.0.1/relay',
  ]) {
    expect(relayUrl(pub), pub).toBe(`wss://${pub}`)
  }

  expect(relayUrl('http://8.8.8.8:8766'), 'plain http to a public IP is upgraded').toBe(
    'wss://8.8.8.8:8766',
  )
})

test('everything else is wss://', () => {
  expect(relayUrl('relay.example.com')).toBe('wss://relay.example.com')
  expect(relayUrl('relay.example.com:8443/path')).toBe('wss://relay.example.com:8443/path')

  expect(relayUrl('walkie-relay.mangrimen.workers.dev')).toBe(
    'wss://walkie-relay.mangrimen.workers.dev',
  )
})

test('look-alikes of a local address are not local', () => {
  expect(relayUrl('10.0.0.1.evil.com'), 'an IP as the start of a name').toBe(
    'wss://10.0.0.1.evil.com',
  )

  expect(relayUrl('evil.local.evil.com'), '.local in the middle').toBe('wss://evil.local.evil.com')
  expect(relayUrl('evil.com/x.local'), '.local in the path').toBe('wss://evil.com/x.local')
  expect(relayUrl('localhost.evil.com')).toBe('wss://localhost.evil.com')
})

test('http(s):// is turned into ws(s)://, https never downgrades', () => {
  expect(relayUrl('https://relay.example.com')).toBe('wss://relay.example.com')

  expect(relayUrl('https://192.168.1.5:8766'), 'https asked for TLS even on a LAN address').toBe(
    'wss://192.168.1.5:8766',
  )

  expect(relayUrl('http://relay.example.com'), 'plain http to a public host is upgraded').toBe(
    'wss://relay.example.com',
  )

  expect(relayUrl('http://192.168.1.5:8766')).toBe('ws://192.168.1.5:8766')
})

test('an explicit ws:// or wss:// is kept as typed', () => {
  expect(relayUrl('ws://relay.example.com')).toBe('ws://relay.example.com')
  expect(relayUrl('WSS://Relay.example.com')).toBe('WSS://Relay.example.com')
})

test('checkRelayUrl accepts only usable ws and wss addresses', () => {
  expect(checkRelayUrl('ws://a.b')?.protocol).toBe('ws:')
  expect(checkRelayUrl('wss://a.b:8443/x')?.host).toBe('a.b:8443')

  for (const bad of [
    'http://a.b',
    'https://a.b',
    'ftp://a.b',
    'garbage',
    '',
    'wss://a.b:99999',
    'ws://',
  ]) {
    expect(checkRelayUrl(bad), bad).toBeNull()
  }
})

test('an access key must be a valid subprotocol token', () => {
  for (const ok of ['abcdefghij0123456789', 'a-B_c.d~e', 'x', 'a'.repeat(KEY_MAX)]) {
    expect(KEY_RE.test(ok), ok).toBe(true)
  }

  for (const bad of [
    '',
    'has space',
    'semi;colon',
    'comma,key',
    'ключключключ',
    'a'.repeat(KEY_MAX + 1), // the key field's maxlength agrees with KEY_RE
    'new\nline',
  ]) {
    expect(KEY_RE.test(bad), JSON.stringify(bad)).toBe(false)
  }
})
