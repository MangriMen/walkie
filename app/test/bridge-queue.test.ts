// The bridge queue: a call that throws at once or hangs leaves no timer and no unhandled rejection behind.
// Run: bun run test from the repo root.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

Object.assign(globalThis, { window: globalThis })
const { queued } = await import('../src/platform/bridge')

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('a synchronous throw rejects the call and clears its timer', async () => {
  const unhandled = vi.fn()
  process.on('unhandledRejection', unhandled)

  await expect(
    queued(() => {
      throw new Error('boom')
    }),
  ).rejects.toThrow('boom')

  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(20_000)
  await Promise.resolve()
  process.off('unhandledRejection', unhandled)
  expect(unhandled).not.toHaveBeenCalled()
})

test('the queue goes on after a failed call, and a hung call times out', async () => {
  const hung = queued(() => new Promise<never>(() => {}))
  const next = queued(async () => 'next')
  const hungResult = expect(hung).rejects.toThrow('timed out')
  await vi.advanceTimersByTimeAsync(8_000)
  await hungResult
  await expect(next).resolves.toBe('next')
  expect(vi.getTimerCount()).toBe(0)
})
