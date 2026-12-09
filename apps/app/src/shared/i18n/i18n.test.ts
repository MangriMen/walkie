import { expect, test } from 'vitest'
// Every message the relay can show a person must have a translation (`srv.<message>`), and every `srv.` key must be
// something the relay or the app really says, so a reworded refusal cannot silently fall back to raw English.
import * as protocol from 'walkie-relay-core/protocol'
import { CLIENT_MESSAGES } from 'walkie-relay-core/protocol'

import { serverMessages } from './i18n'

const APP_SIDE = ['invalid server address'] // said by the app itself, not the relay

test('every refusal text the relay-core defines is a client message with a translation', () => {
  const defined = Object.entries(protocol)
    .filter(
      ([name, v]) => typeof v === 'string' && (name.startsWith('ERR_') || name === 'IP_DAY_LIMIT'),
    )
    .map(([, v]) => v as string)
  const have = new Set(serverMessages())

  expect(defined.filter(m => !CLIENT_MESSAGES.includes(m) || !have.has(m))).toEqual([])

  // the two texts the gate and the Node relay send outside the ERR_ list of old
  for (const m of ['too many attempts, wait a few minutes', 'server error']) {
    expect(CLIENT_MESSAGES).toContain(m)
    expect(have.has(m)).toBe(true)
  }
})

test('every relay message has a translation', () => {
  const have = new Set(serverMessages())
  expect(CLIENT_MESSAGES.filter(m => !have.has(m))).toEqual([])
})

test('no translation is left behind for a message nobody sends', () => {
  const said = new Set([...CLIENT_MESSAGES, ...APP_SIDE])
  expect(serverMessages().filter(m => !said.has(m))).toEqual([])
})
