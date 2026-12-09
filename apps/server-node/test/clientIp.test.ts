// Which address the per-IP limits count: the socket's peer, or what a trusted proxy appended to X-Forwarded-For.
import type { IncomingMessage } from 'node:http'

import { expect, test } from 'vitest'

import { clientIp, plainIp } from '../src/clientIp.ts'

const req = (peer: string | undefined, xff?: string) =>
  ({
    socket: { remoteAddress: peer },
    headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
  }) as unknown as IncomingMessage

test('clientIp', () => {
  expect(plainIp('::ffff:1.2.3.4')).toBe('1.2.3.4')
  expect(plainIp('2001:db8::1')).toBe('2001:db8::1')
  expect(clientIp(req('::ffff:9.9.9.9'), []), 'no proxy: the peer').toBe('9.9.9.9')
  expect(clientIp(req(undefined), []), 'no peer at all').toBe('unknown')

  expect(clientIp(req('9.9.9.9', '1.1.1.1'), []), 'an untrusted peer cannot set its address').toBe(
    '9.9.9.9',
  )

  expect(
    clientIp(req('127.0.0.1', '6.6.6.6, 1.1.1.1'), ['127.0.0.1']),
    'the last entry is the one our proxy appended',
  ).toBe('1.1.1.1')

  expect(
    clientIp(req('::ffff:127.0.0.1', '2001:db8::7'), ['127.0.0.1']),
    'a dual-stack proxy peer, an IPv6 client',
  ).toBe('2001:db8::7')

  expect(
    clientIp(req('127.0.0.1'), ['127.0.0.1']),
    'a proxy that sent no header: the proxy itself',
  ).toBe('127.0.0.1')

  expect(clientIp(req('127.0.0.1', 'not-an-ip'), ['127.0.0.1']), 'junk is not an address').toBe(
    '127.0.0.1',
  )

  expect(
    clientIp(req('127.0.0.1', '1.1.1.1, <script>'), ['127.0.0.1']),
    'junk in the last place',
  ).toBe('127.0.0.1')
})
