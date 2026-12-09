import { expect, test } from 'vitest'
// The app cuts a message at MAX_TEXT characters; the relay refuses a payload over maxCipher. Both numbers must agree
// for the worst text, not for a typical one: JSON escapes control characters to 6 bytes each, an emoji is 4 bytes.
import { DEFAULT_LIMITS } from 'walkie-relay-core/limits'

import { deriveRoom } from '../src/features/room/model/crypto'

Object.assign(globalThis, { location: { host: 'page.example:5173', protocol: 'http:' } }) // relay.ts reads it on load
const { MAX_NAME, MAX_TEXT, splitText } = await import('../src/features/room/api/relay')

const cases: [string, string][] = [
  ['emoji (4 bytes each)', '😀'],
  ['quotes (escaped, 2 bytes)', '"'],
  ['newlines (escaped, 2 bytes)', '\n'],
  ['control characters (escaped, 6 bytes)', '\u0001'],
  ['Cyrillic (2 bytes)', 'ж'],
]

test.each(cases)('the longest message of %s fits the relay limit', async (_, ch) => {
  const keys = await deriveRoom('a secret for the wire test', 1000)

  for (const part of splitText(ch.repeat(MAX_TEXT * 3))) {
    const c = keys.encrypt({
      u: 2 ** 48 - 1,
      n: ch.repeat(MAX_NAME),
      t: part,
      c: 2 ** 53 - 1,
      s: Date.now(),
    })

    expect(c.length, `${Array.from(part).length} characters`).toBeLessThanOrEqual(
      DEFAULT_LIMITS.maxCipher,
    )
  }
})
