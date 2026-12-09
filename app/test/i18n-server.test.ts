import { expect, test } from 'vitest'
// Every message the relay can show a person must have a translation (`srv.<message>`), and every `srv.` key must be
// something the relay or the app really says, so a reworded refusal cannot silently fall back to raw English.
import { CLIENT_MESSAGES } from 'walkie-relay-core/protocol'

import { serverMessages } from '../src/shared/i18n/i18n'

const APP_SIDE = ['invalid server address'] // said by the app itself, not the relay

test('every relay message has a translation', () => {
  const have = new Set(serverMessages())
  expect(CLIENT_MESSAGES.filter(m => !have.has(m))).toEqual([])
})

test('no translation is left behind for a message nobody sends', () => {
  const said = new Set([...CLIENT_MESSAGES, ...APP_SIDE])
  expect(serverMessages().filter(m => !said.has(m))).toEqual([])
})
