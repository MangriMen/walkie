// The storage helpers and the fallback user id. Run: bun run test from the repo root.
import { expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { abortable, fallbackUid, load, save, utcDay } = await import('../src/shared/utils/util')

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

test('utcDay: the UTC date, not the local one', () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 31, 23, 30) })
  expect(utcDay()).toBe('2026-12-31')
  vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 30))
  expect(utcDay()).toBe('2027-01-01')
  vi.useRealTimers()
})

test('abortable: the result when not aborted; at once the abort reason when aborted, the late result ignored', async () => {
  expect(await abortable(Promise.resolve(5), new AbortController().signal)).toBe(5)

  await expect(
    abortable(Promise.reject(new Error('no subtle')), new AbortController().signal),
  ).rejects.toThrow('no subtle')

  const ctl = new AbortController()
  let finish!: (v: number) => void
  const waiting = abortable(new Promise<number>(r => (finish = r)), ctl.signal)
  ctl.abort(new Error('left'))
  await expect(waiting).rejects.toThrow('left')
  finish(7) // the key derivation ends later: nothing more happens
  await expect(abortable(Promise.resolve(1), ctl.signal), 'already aborted').rejects.toThrow('left')
})
