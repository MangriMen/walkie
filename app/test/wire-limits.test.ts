import { expect, test } from 'vitest'
// The app cuts a message at MAX_TEXT characters; the relay refuses a payload over maxCipher. Both numbers must agree
// for the worst text, not for a typical one: JSON escapes control characters to 6 bytes each, an emoji is 4 bytes.
import { DEFAULT_LIMITS } from 'walkie-relay-core/limits'

import { deriveRoom } from '../src/features/room/model/crypto'
import {
  MAX_NAME,
  MAX_TEXT,
  createOutbox,
  cutName,
  splitText,
} from '../src/features/room/model/outbox'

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
      n: cutName(ch.repeat(MAX_NAME * 3)), // the longest name the app sends, cut as the outbox cuts it
      t: part,
      c: 2 ** 53 - 1,
      s: Date.now(),
    })

    expect(c.length, `${Array.from(part).length} characters`).toBeLessThanOrEqual(
      DEFAULT_LIMITS.maxCipher,
    )
  }
})

// Was a bug: the name was cut at MAX_NAME UTF-16 units: 16 emoji instead of 32, and an odd cut left half an emoji.
test('the name goes out cut at MAX_NAME characters, like the text: an emoji is not cut in two', async () => {
  const keys = await deriveRoom('a secret for the name test', 1000)
  const sent: string[] = []
  const sock = { send: (s: string) => void sent.push(s) } as unknown as WebSocket
  createOutbox({ keys, uid: 1, name: `a${'😀'.repeat(MAX_NAME)}` }).say(sock, 'hi')
  const name = keys.decrypt(JSON.parse(sent[0]).c)!.n

  expect(Array.from(name).length).toBe(MAX_NAME)
  expect(name).toBe(`a${'😀'.repeat(MAX_NAME - 1)}`)
})
