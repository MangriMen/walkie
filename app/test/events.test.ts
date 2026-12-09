// How the glasses' events are routed. The traps: a single tap arrives with no event type at all (protobuf drops
// zero), and audio frames must never look like taps. Run: bun run test from the repo root.
import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { expect, test } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { routeGlassesEvents } = await import('../src/features/glasses/model/events')

type Ev = Parameters<Parameters<typeof routeGlassesEvents>[0]['onEvenHubEvent']>[0]

function rig() {
  const log: string[] = []

  let handler: (e: Ev) => void = () => {}

  const bridge = {
    onEvenHubEvent(h: (e: Ev) => void) {
      handler = h

      return () => log.push('unsubscribed')
    },
    shutDownPageContainer: (n: number) => void log.push(`shutdown ${n}`),
  }
  const unsubscribe = routeGlassesEvents(bridge as never, {
    pcm: d => void log.push(`pcm ${d.length}`),
    tap: () => void log.push('tap'),
    live: () => void log.push('live'),
    cancelRecording: () => void log.push('cancel'),
    toggleText: () => void log.push('toggle'),
    edge: d => void log.push(`edge ${d}`),
    background: () => void log.push('background'),
    foreground: () => void log.push('foreground'),
    exit: () => void log.push('exit'),
  })

  return { send: (e: unknown) => handler(e as Ev), log, unsubscribe }
}

const T = OsEventTypeList

test('an audio frame is a frame, not a tap', () => {
  const { send, log } = rig()
  send({ audioEvent: { audioPcm: new Uint8Array(640) } })
  expect(log).toEqual(['pcm 640'])
})

test('a tap arrives with an empty eventType (zero is not sent): sysEvent or textEvent without a type', () => {
  const a = rig()
  a.send({ sysEvent: {} })
  expect(a.log).toEqual(['tap'])
  const b = rig()
  b.send({ textEvent: {} })
  expect(b.log).toEqual(['tap'])
  const c = rig()
  c.send({ sysEvent: { eventType: T.CLICK_EVENT } })
  expect(c.log).toEqual(['tap'])
})

test('the hide menu item toggles the text', () => {
  const { send, log } = rig()
  send({ menuItemClickEvent: { itemID: 3 } })
  expect(log).toEqual(['toggle'])
})

test('a long press toggles the text, its release does nothing', () => {
  const { send, log } = rig()
  send({ sysEvent: { eventType: T.LONG_PRESS_EVENT } })
  send({ sysEvent: { eventType: T.LONG_PRESS_RELEASE_EVENT } })
  expect(log).toEqual(['toggle'])
})

test('an event with no envelope at all does nothing', () => {
  const { send, log } = rig()
  send({})
  send({ audioEvent: {} })
  expect(log).toEqual([])
})

test('a double tap asks the system to close, from either envelope, and is not also a tap', () => {
  const a = rig()
  a.send({ sysEvent: { eventType: T.DOUBLE_CLICK_EVENT } })
  expect(a.log).toEqual(['shutdown 1'])
  const b = rig()
  b.send({ textEvent: { eventType: T.DOUBLE_CLICK_EVENT } })
  expect(b.log).toEqual(['shutdown 1'])
})

test('menu items', () => {
  const { send, log } = rig()
  send({ menuItemClickEvent: { itemID: 1 } })
  send({ menuItemClickEvent: { itemID: 2 } })
  send({ menuItemClickEvent: { itemID: 99 } })
  expect(log).toEqual(['live', 'cancel'])
})

test('edges of the text: the bottom is "older", the top is "newer"', () => {
  const { send, log } = rig()
  send({ textEvent: { eventType: T.SCROLL_BOTTOM_EVENT } })
  send({ textEvent: { eventType: T.SCROLL_TOP_EVENT } })
  expect(log).toEqual(['edge older', 'edge newer'])
})

test('lifecycle', () => {
  const { send, log } = rig()
  send({ sysEvent: { eventType: T.FOREGROUND_EXIT_EVENT } })
  send({ sysEvent: { eventType: T.FOREGROUND_ENTER_EVENT } })
  send({ sysEvent: { eventType: T.SYSTEM_EXIT_EVENT } })
  send({ sysEvent: { eventType: T.ABNORMAL_EXIT_EVENT } })
  expect(log).toEqual(['background', 'foreground', 'exit', 'exit'])
})

test('the unsubscribe function of the bridge is returned', () => {
  const { unsubscribe, log } = rig()
  unsubscribe()
  expect(log).toEqual(['unsubscribed'])
})
