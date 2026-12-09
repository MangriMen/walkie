// The buffer of one recording: whole 16-bit samples go out, a sample cut in half stays for the next chunk.
import { expect, test } from 'vitest'

import { createPcmBuffer } from '../src/features/speech/lib/localStt'

const bytes = (n: number, from = 0) => Uint8Array.from({ length: n }, (_, i) => (from + i) & 0xff)

test('a sample cut in half stays for the next chunk', () => {
  const buf = createPcmBuffer()
  buf.append(bytes(5))

  expect([...buf.take()]).toEqual([0, 1, 2, 3])

  buf.append(Uint8Array.of(9))

  expect([...buf.take()]).toEqual([4, 9])
})

test('the odd byte survives when the buffer of a long recording is replaced', () => {
  const buf = createPcmBuffer()
  const long = (1 << 20) + 1 // grows the buffer past 1 MiB and ends in the middle of a sample
  buf.append(bytes(long, 5)) // the last byte is 5, not 0: a lost byte must show

  expect(buf.take().length).toBe(long - 1)

  buf.append(Uint8Array.of(0x7f))

  expect([...buf.take()]).toEqual([5, 0x7f])
})

test('clear forgets what was recorded', () => {
  const buf = createPcmBuffer()
  buf.append(bytes(8))
  buf.clear()

  expect(buf.take().length).toBe(0)
})
