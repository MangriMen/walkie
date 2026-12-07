// The storage helpers and the fallback user id. Run: bun run test from the repo root.
import { expect, test } from 'vitest'
const mem = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
})
const { fallbackUid, load, save } = await import('../src/shared/util')

test('fallbackUid: random, a safe integer above real ids, the same on every call', () => {
  const a = fallbackUid()
  expect(Number.isSafeInteger(a) && a >= 2 ** 31, 'above 32-bit Even ids').toBe(true)
  expect(fallbackUid(), 'stays the same').toBe(a)
  expect(load('uid')).toBe(String(a))
  mem.clear()
  expect(fallbackUid(), 'another installation gets another id').not.toBe(a)
})

test('a broken storage reads as empty and writes nothing', () => {
  Object.assign(globalThis, {
    localStorage: {
      getItem() {
        throw new Error('blocked')
      },
      setItem() {
        throw new Error('blocked')
      },
    },
  })
  expect(load('x')).toBeNull()
  expect(() => save('x', '1')).not.toThrow()
  expect(Number.isSafeInteger(fallbackUid())).toBe(true)
})
