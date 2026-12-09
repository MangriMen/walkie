// What the relay reports, as the room writes it (room/lib/roomEvents.ts): a refused typed message goes back into the
// field, a limit alone does not. Run: bun run test from the repo root.
import { afterEach, expect, test, vi } from 'vitest'

Object.assign(globalThis, { location: { host: 'x', protocol: 'http:' } }) // api/relay.ts reads it on load
const { createRoomEvents } = await import('../src/features/room/lib/roomEvents')
const { createDraft } = await import('../src/features/room/model/roomForm')

afterEach(() => void vi.useRealTimers())

function setup() {
  const back: string[] = []
  const draft = createDraft()
  const events = createRoomEvents({
    store: { set() {}, get: () => ({ roomCap: 0 }) } as never,
    messages: {} as never,
    display: {} as never,
    draft,
    putBack: text => void back.push(text),
  })

  return { back, draft, events }
}

// Was a bug: the relay sends the echo of the message that used up the budget, then a limit frame; the delivered typed
// text was put back into the field as if refused (also by a limit another user's message reached).
test('a limit frame does not put the typed message back: it was delivered', () => {
  const { back, draft, events } = setup()
  draft.keep('hello')
  events.onLimit?.('room limit reached for today')
  events.onLimit?.('daily limit for your address')
  expect(back).toEqual([])
})

test('a refused typed message goes back; a refused transcript leaves it kept', () => {
  const { back, draft, events } = setup()
  draft.keep('a long typed text')
  events.onRefused?.('spoken words')
  expect(back, 'another say').toEqual([])
  events.onRefused?.('typed text') // a part of it (long texts go as several messages)
  expect(back).toEqual(['a long typed text'])
  events.onRefused?.('typed text')
  expect(back, 'once').toEqual(['a long typed text'])
})

test('a refusal more than 10 s after the typed message does not put it back', () => {
  vi.useFakeTimers()
  const { back, draft, events } = setup()
  draft.keep('hello')
  vi.advanceTimersByTime(10_000)
  events.onRefused?.('hello')
  expect(back).toEqual([])
})
