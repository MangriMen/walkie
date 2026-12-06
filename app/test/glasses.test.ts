// Run: bun test/glasses.test.ts (from app/). The glasses page: wrapping by pixel width, the scroll window, the anchor
// in a full feed, untrusted text.
Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})
const { createDisplay, wrap, INNER_W } = await import('../src/glasses')
const { getTextWidth } = await import('@evenrealities/pretext')

let fails = 0
const ok = (cond: unknown, what: string) => { if (!cond) { fails++; console.log('FAIL', what) } else console.log('ok  ', what) }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// wrapping
const rows = wrap('Слово ' + 'Донаудиовизуальнопротивоэнциклопедическийнеобыкновенноказуистический'.repeat(2) + ' и ещё несколько обычных слов в конце фразы', INNER_W)
ok(rows.every(r => getTextWidth(r) <= INNER_W), `every row fits the width (${rows.length} rows)`)
ok(rows.join('').replace(/ /g, '') === ('Слово' + 'Донаудиовизуальнопротивоэнциклопедическийнеобыкновенноказуистический'.repeat(2) + 'иещёнесколькообычныхсловвконцефразы'), 'wrapping loses no characters')
ok(wrap('', INNER_W).length === 1 && wrap('a\nb', INNER_W).join('|') === 'a|b', 'empty text and explicit newlines')

// the display
const shown: string[] = []
const bridge: any = { textContainerUpgrade: async (c: any) => (shown.push(c.content), true) }
const msg = (text: string, name = 'Ann') => ({ uid: 1, name, text, ts: 0 })
const lines = () => shown.at(-1)!.split('\n')

{
  const feed = Array.from({ length: 20 }, (_, i) => msg(`сообщение номер ${i + 1}`))
  const d = createDisplay(bridge, () => 'HEAD', feed)
  d.schedule(); await sleep(300)
  ok(lines().length === 9 && lines()[0] === 'HEAD' && lines().at(-1)!.endsWith('20'), 'header plus 8 newest rows (9 lines: the page must not fill the container)')
  d.scroll(1); await sleep(300)
  ok(lines()[0] === 'HEAD · -4' && lines().at(-1)!.endsWith('16') && lines()[1].endsWith('9'), `one swipe moves the window by 4 lines (${lines()[0]})`)
  d.scroll(1); d.scroll(1); d.scroll(1); d.scroll(1); await sleep(300)
  ok(lines()[0] === 'HEAD · -12' && lines()[1].endsWith('1'), `the window stops at the oldest line (${lines()[0]})`)
  d.scroll(-1); await sleep(300)
  ok(lines()[0] === 'HEAD · -8', 'a swipe the other way moves back by 4 lines, from the edge')
  d.follow(); await sleep(300)
  ok(lines()[0] === 'HEAD' && lines().at(-1)!.endsWith('20'), 'follow goes back to the newest')
}

// smooth mode: no window of ours, the firmware scrolls; as many newest rows as one write holds
{
  const feed = Array.from({ length: 200 }, (_, i) => msg(`сообщение номер ${i + 1}`))
  const d = createDisplay(bridge, () => 'HEAD', feed, () => true)
  d.schedule(); await sleep(300)
  ok(shown.at(-1)!.length <= 1900 && lines()[0] === 'HEAD' && lines().at(-1)!.endsWith('200') && lines().length > 20, `smooth mode sends the newest rows up to the write limit (${lines().length} lines)`)
}

// full feed: a message arrives and the oldest is dropped, the reader's place must not move
{
  const feed = Array.from({ length: 100 }, (_, i) => msg(i === 0 ? 'первое ' + 'очень длинное '.repeat(12) : `m${i}`))
  const d = createDisplay(bridge, () => 'H', feed)
  d.schedule(); await sleep(300)
  d.scroll(1); d.scroll(1); await sleep(300)
  const before = lines().slice(1).join('\n')
  const first = lines()[0]
  feed.shift() // the oldest (a multi-row message) leaves a full feed ...
  feed.push(msg('новое')) // ... and a one-row message arrives
  d.schedule(); await sleep(300)
  ok(lines().slice(1).join('\n') === before, `the rows on screen stay the same (${first} -> ${lines()[0]})`)
  feed.length = 0 // a reset: nothing to hold on to
  feed.push(msg('после сброса'))
  d.schedule(); await sleep(300)
  ok(lines()[0] === 'H' && lines()[1].includes('после сброса'), 'after a feed reset the window follows the newest again')
}

// untrusted text
{
  const feed = Array.from({ length: 5 }, () => msg('\t'.repeat(250) + '\r'.repeat(200) + '​'.repeat(50)))
  const d = createDisplay(bridge, () => 'H', feed)
  d.schedule(); await sleep(300)
  ok(shown.at(-1)!.length <= 2000 && !/[\t\r]/.test(shown.at(-1)!), `tabs, carriage returns and zero-width characters cannot grow the page (${shown.at(-1)!.length} characters)`)
}

console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
