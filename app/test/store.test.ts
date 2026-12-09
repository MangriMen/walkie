// Run: bun run test from the repo root. The store: get, set by patch, subscribe and stop.
import { expect, test } from 'vitest'

const { createStore } = await import('../src/features/status/model/store')

test('set applies a patch: the fields given change, the others stay; get returns a new object', () => {
  const store = createStore({ a: 1, b: 'x' })
  const before = store.get()
  store.set({ a: 2 })
  expect(store.get()).toEqual({ a: 2, b: 'x' })
  expect(before, 'a value already read does not change under the reader').toEqual({ a: 1, b: 'x' })
})

test('every subscriber is told after every set, with the new value; unsubscribe stops it', () => {
  const store = createStore({ n: 0 })
  const seen: number[] = []
  const other: number[] = []
  const stop = store.subscribe(s => void seen.push(s.n))
  store.subscribe(s => void other.push(s.n))
  store.set({ n: 1 })
  store.set({ n: 1 }) // the same value: still told (a redraw costs little, a missed one is a bug)
  stop()
  store.set({ n: 2 })
  expect(seen).toEqual([1, 1])
  expect(other).toEqual([1, 1, 2])
})

test('a subscriber sees the value already set when it is told, also for a set made from inside another subscriber', () => {
  const store = createStore({ n: 0, m: 0 })
  const seen: string[] = []

  store.subscribe(s => {
    if (s.n === 1 && s.m === 0) {
      store.set({ m: 1 })
    }
  })

  store.subscribe(() => void seen.push(`${store.get().n}${store.get().m}`))
  store.set({ n: 1 })
  expect(seen.at(-1)).toBe('11')
})
