// A group of timers cancelled together; one run waiting at a time, the sooner wins. Run: bun run test from the repo root.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

Object.assign(globalThis, { window: globalThis })
const { createSoonest, createTimers } = await import('../src/shared/utils/timers')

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

test('soonest: one run waiting at a time; a later ask changes nothing, a sooner one replaces it', () => {
  let runs = 0
  const ask = createSoonest(() => runs++)
  ask(100)
  ask(300) // a run is due sooner: nothing changes
  vi.advanceTimersByTime(99)
  expect(runs).toBe(0)
  vi.advanceTimersByTime(1)
  expect(runs).toBe(1)
  vi.advanceTimersByTime(1_000)
  expect(runs, 'the later ask was not kept').toBe(1)
  ask(300)
  ask(40) // sooner: replaces the waiting run
  vi.advanceTimersByTime(40)
  expect(runs).toBe(2)
  vi.advanceTimersByTime(1_000)
  expect(runs, 'the replaced run does not come').toBe(2)
})

test('soonest: the run may ask for the next one from inside', () => {
  const at: number[] = []
  const ask = createSoonest(() => {
    at.push(performance.now())

    if (at.length < 3) {
      ask(50)
    }
  })
  const start = performance.now()
  ask(50)
  vi.advanceTimersByTime(1_000)
  expect(at.map(t => t - start)).toEqual([50, 100, 150])
})
