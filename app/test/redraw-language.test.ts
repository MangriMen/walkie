// followLanguage: the glasses menu is relabelled for a new language, and a failed relabel is tried again on the next change.
// Run: bun run test from the repo root.
import { expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { followLanguage } = await import('../src/app/redraw')
const { setLangPref, setClockPref } = await import('../src/shared/i18n/i18n')

const settle = () => new Promise(r => setTimeout(r, 0))

test('a failed relabel (false or a throw) does not mark the language as labelled; the next change retries', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setLangPref('en')
  const results: (boolean | Error)[] = [false, new Error('timeout'), true]
  const menu = vi.fn(async () => {
    const r = results.shift() ?? true

    if (r instanceof Error) {
      throw r
    }

    return r
  })

  followLanguage({ menu }, 'en')
  setLangPref('ru') // false
  await settle()
  setClockPref('24') // not a language change, but the language is still not labelled: tries again (throws)
  await settle()
  setClockPref('12') // works
  await settle()
  expect(menu).toHaveBeenCalledTimes(3)
  setClockPref('auto') // labelled now: the clock alone does nothing
  await settle()
  expect(menu).toHaveBeenCalledTimes(3)
  vi.restoreAllMocks()
})
