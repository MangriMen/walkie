// A group of timers cancelled together. Run: bun run test from the repo root.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

Object.assign(globalThis, { window: globalThis })
const { createTimers } = await import('../src/shared/timers')

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('after: each timer fires once, at its time', () => {
  const timers = createTimers()
  const fired: string[] = []
  timers.after(100, () => fired.push('a'))
  timers.after(50, () => fired.push('b'))
  vi.advanceTimersByTime(99)
  expect(fired).toEqual(['b'])
  vi.advanceTimersByTime(1_000)
  expect(fired).toEqual(['b', 'a'])
})

test('clear: nothing pending fires; the group can be used again', () => {
  const timers = createTimers()
  const fired: string[] = []
  timers.after(100, () => fired.push('old'))
  timers.after(200, () => fired.push('old'))
  timers.clear()
  timers.after(100, () => fired.push('new'))
  vi.advanceTimersByTime(1_000)
  expect(fired).toEqual(['new'])
})

test('a timer may clear the group from inside: the others are dropped', () => {
  const timers = createTimers()
  const fired: string[] = []
  timers.after(10, () => (fired.push('first'), timers.clear()))
  timers.after(20, () => fired.push('second'))
  vi.advanceTimersByTime(1_000)
  expect(fired).toEqual(['first'])
})
