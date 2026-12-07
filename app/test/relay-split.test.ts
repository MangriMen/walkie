// Run: bun test/relay-split.test.ts (from app/). A long transcript is split into messages of at most 500 characters.
Object.assign(globalThis, { window: globalThis, document: { addEventListener() {} }, location: { host: 'x' } })
const { splitText } = await import('../src/room/relay')
let fails = 0
const ok = (c: unknown, w: string) => {
  if (!c) {
    fails++
    console.log('FAIL', w)
  } else console.log('ok  ', w)
}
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
console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
