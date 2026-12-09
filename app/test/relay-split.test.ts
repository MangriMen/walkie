// Run: bun run test from the repo root. A long transcript is split into messages of at most 500 characters.
import { expect, test } from 'vitest'

Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {} },
  location: { host: 'x' },
})

const { splitText } = await import('../src/features/room/api/relay')
const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()

test('splitText', () => {
  ok(splitText('привет').join() === 'привет', 'a short text is one message')
  const long = Array.from({ length: 300 }, (_, i) => `слово${i}`).join(' ')
  const parts = splitText(long)

  ok(
    parts.length > 1 && parts.every(p => Array.from(p).length <= 500),
    `long text: ${parts.length} parts, each at most 500 characters`,
  )

  ok(parts.join(' ') === long, 'cut at spaces, nothing lost')
  const solid = splitText('я'.repeat(1200))
  ok(solid.map(p => p.length).join() === '500,500,200', 'no spaces: hard cut at 500')
  ok(splitText('  ').length === 0, 'blank text sends nothing')
})
