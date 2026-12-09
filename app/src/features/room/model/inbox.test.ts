// The inbox (room/model/inbox.ts): the position in the room's history and the replays it drops, with real room keys.
// Run: bun run test from the repo root.
import { expect, test } from 'vitest'

const { createInbox } = await import('./inbox')
const { deriveRoom, generateSecret } = await import('./crypto')

const keys = await deriveRoom(generateSecret(), 1000)

function setup() {
  const got: string[] = []
  const inbox = createInbox(keys, 7, {
    echoed() {},
    quota() {},
    msg: m => void got.push(m.text),
  })

  return { got, inbox }
}

const said = (cid: number, text: string) => keys.encrypt({ u: 9, n: 'Bob', t: text, c: cid, s: 0 })

// Was a bug: a new epoch (the relay says it restarted) cleared the messages already shown, so a relay could make the
// app show old messages again as if they were new: fake a restart, then send the stored ciphertexts under new ids.
test('a reset starts the history over but keeps what was shown: an old message replayed after it is dropped', () => {
  const { got, inbox } = setup()
  const hello = said(1, 'hello')
  expect(inbox.joined('e1')).toBe(true)
  inbox.msg({ type: 'msg', id: 1, c: hello })
  inbox.msg({ type: 'msg', id: 2, c: said(2, 'second') })

  expect(inbox.joined('e2'), 'a new epoch is a reset').toBe(true)

  expect(inbox.position(), 'the new history starts from its beginning').toEqual({
    lastSeenId: 0,
    epoch: 'e2',
  })

  inbox.msg({ type: 'msg', id: 1, c: hello }) // the relay replays a stored ciphertext under the new epoch
  inbox.msg({ type: 'msg', id: 2, c: said(3, 'after the restart') })
  expect(got).toEqual(['hello', 'second', 'after the restart'])
  expect(inbox.position().lastSeenId).toBe(2)
})

test('the same epoch at a rejoin is no reset: the position is kept', () => {
  const { got, inbox } = setup()
  inbox.joined('e1')
  inbox.msg({ type: 'msg', id: 4, c: said(1, 'one') })
  expect(inbox.joined('e1')).toBe(false)
  expect(inbox.position()).toEqual({ lastSeenId: 4, epoch: 'e1' })
  inbox.msg({ type: 'msg', id: 4, c: said(2, 'same id again') })
  expect(got).toEqual(['one'])
})
