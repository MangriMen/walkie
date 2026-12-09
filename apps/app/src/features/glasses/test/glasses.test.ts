// Run: bun run test from the repo root. The glasses page: wrapping by pixel width, the scroll window, the anchor
// in a full feed, untrusted text.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })

Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})

const { createDisplay } = await import('../lib/display')
const { framed } = await import('@/features/status/model/status')
type HeaderView = import('@/features/status/model/status').HeaderView
const { wrap, rowsOf, INNER_W } = await import('../model/rows')
const { getTextWidth } = await import('@evenrealities/pretext')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
/** The header as glassesHeader() builds it, around a fixed status text (and battery corner). */
const header =
  (text: () => string, corner = '') =>
  (view: HeaderView) => ({ ...framed(text(), corner, view), wakeIn: 0 })
// Virtual time: the waits below let the display's write throttle run, they are not real delays.
const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('wrapping by pixel width', () => {
  const rows = wrap(
    'Слово ' +
      'Донаудиовизуальнопротивоэнциклопедическийнеобыкновенноказуистический'.repeat(2) +
      ' и ещё несколько обычных слов в конце фразы',
    INNER_W,
  )

  ok(
    rows.every(r => getTextWidth(r) <= INNER_W),
    `every row fits the width (${rows.length} rows)`,
  )

  ok(
    rows.join('').replace(/ /g, '') ===
      'Слово' +
        'Донаудиовизуальнопротивоэнциклопедическийнеобыкновенноказуистический'.repeat(2) +
        'иещёнесколькообычныхсловвконцефразы',
    'wrapping loses no characters',
  )

  ok(
    wrap('', INNER_W).length === 1 && wrap('a\nb', INNER_W).join('|') === 'a|b',
    'empty text and explicit newlines',
  )
})

test('hanging indent: continuation rows are indented and still fit', () => {
  const rows = wrap('слово '.repeat(60), INNER_W, 2)

  ok(
    rows.length > 2 &&
      !rows[0].startsWith(' ') &&
      rows.slice(1).every(r => r.startsWith('  ') && r[2] !== ' '),
    'rows after the first are indented',
  )

  ok(
    rows.every(r => getTextWidth(r) <= INNER_W),
    'indented rows fit the width',
  )

  ok(
    wrap('a\n\nb', INNER_W, 2).join('|') === 'a||  b',
    'an empty row stays empty, a new paragraph is indented',
  )

  const long = wrap('Я'.repeat(200), INNER_W, 2)

  ok(
    long.every(r => getTextWidth(r) <= INNER_W) &&
      long.join('').replace(/ /g, '') === 'Я'.repeat(200),
    'a cut word loses nothing',
  )
})

test('the time is shown only when the minute changes', () => {
  const at = (min: number) => ({
    id: 0,
    uid: 1,
    name: 'Ann',
    text: 'hi',
    ts: Date.UTC(2026, 0, 1, 12, min, 5) / 1000, // unix seconds, as on the wire
  })
  const a = at(0)
  const b = { ...at(0), ts: a.ts + 30 } // the same minute, 30 s later
  const c = { ...at(1), ts: b.ts + 30 } // the next minute
  ok(/^\d{1,2}:\d{2}( [AP]M)? Ann: hi$/.test(rowsOf(a)[0]), 'the first message has the time')
  ok(rowsOf(b, a)[0] === 'Ann: hi', 'the same minute: no time')
  ok(/^\d{1,2}:\d{2}( [AP]M)? Ann: hi$/.test(rowsOf(c, b)[0]), 'another minute: the time is back')

  ok(
    /^\d/.test(rowsOf(b)[0]),
    'the same message without a neighbour is rebuilt with the time (cache key includes it)',
  )
})

test('the name is shown whole, as on the phone (an automatic nickname too), so two people are never mixed up', () => {
  const auto = rowsOf({ id: 0, uid: 1, name: 'u2280377921', text: 'hi', ts: 0 })
  ok(auto[0].includes('u2280377921: hi'), 'the automatic nickname is not cut')

  const rows = rowsOf({ id: 0, uid: 1, name: '123456789😀tail', text: 'hi', ts: 0 })
  ok(rows[0].includes('123456789😀tail: hi'), 'a long name with an emoji is whole')
})

// the display: two containers, 1 = body (messages, newest first), 2 = header
const writes: { id: number; content: string }[] = []
const bridge: any = {
  textContainerUpgrade: async (c: any) => (
    writes.push({ id: c.containerID, content: c.content }),
    true
  ),
}
const msg = (text: string, name = 'Ann') => ({ id: 0, uid: 1, name, text, ts: 0 })
type Msg = ReturnType<typeof msg>

/** The feed as messages/lib/messages.ts keeps it: an added message is counted, clear() starts a new generation. */
function feedOf(msgs: Msg[]) {
  const list = [...msgs]
  let generation = 0
  let added = list.length

  return {
    list,
    get generation() {
      return generation
    },
    get added() {
      return added
    },
    push(...m: Msg[]) {
      list.push(...m)
      added += m.length
    },
    /** The oldest leaves a full feed (messages/lib/messages.ts keeps the last 100). */
    shift() {
      list.shift()
    },
    clear() {
      list.length = 0
      generation++
      added = 0
    },
  }
}

const body = () => writes.filter(w => w.id === 1).at(-1)!.content
const head = () => writes.filter(w => w.id === 2).at(-1)!.content
const bodyWrites = () => writes.filter(w => w.id === 1).length
const hint = (h: string) => h.replace(/\s+/g, ' ') // the hint sits at the far end, padded by spaces
const lines = () => body().split('\n')
const num = (line: string) => Number(line.match(/(\d+)$/)![1])

test('live page and history paging', async () => {
  const feed = feedOf(Array.from({ length: 20 }, (_, i) => msg(`сообщение номер ${i + 1}`)))
  const d = createDisplay(
    bridge,
    header(() => 'HEAD'),
    feed,
  )
  d.schedule()
  await sleep(500)

  ok(
    hint(head()) === 'HEAD ▼' &&
      lines().length === 8 &&
      num(lines()[0]) === 20 &&
      num(lines()[7]) === 13,
    'live page: 8 newest rows, newest first, header in its own container',
  )

  d.edge('newer')
  await sleep(500)
  ok(bodyWrites() === 1, 'a swipe "newer" on the live page does nothing')
  d.edge('older')
  await sleep(500)

  ok(
    head() === 'HEAD · -5' &&
      num(lines()[0]) === 15 &&
      lines().length === 15 &&
      num(lines().at(-1)!) === 1,
    `"older" opens a history page 5 rows down (${head()}), up to the oldest`,
  )

  const writesBefore = bodyWrites()
  d.edge('older')
  await sleep(500)
  ok(bodyWrites() === writesBefore, 'at the oldest message "older" does nothing')
  d.edge('newer')
  await sleep(500)

  ok(
    hint(head()) === 'HEAD ▼' && lines().length === 8 && num(lines()[0]) === 20,
    '"newer" from the first history page is back on the live page',
  )

  d.edge('older')
  d.edge('older')
  await sleep(500)
  ok(head() === 'HEAD · -5', 'two events in a row flip once (pause between flips)')
  d.follow()
  await sleep(500)
  ok(hint(head()) === 'HEAD ▼' && num(lines()[0]) === 20, 'follow goes back to the live page')
})

test('a long feed: pages are limited in bytes and overlap', async () => {
  const feed = feedOf(
    Array.from({ length: 100 }, (_, i) =>
      msg(`сообщение номер ${i + 1}, достаточно длинное чтобы занять строку`),
    ),
  )
  const d = createDisplay(
    bridge,
    header(() => 'H'),
    feed,
  )
  d.schedule()
  await sleep(500)
  d.edge('older')
  await sleep(500)
  const page1 = lines()

  ok(
    new TextEncoder().encode(body()).length <= 1950,
    `a history page fits one write (${new TextEncoder().encode(body()).length} bytes, ${page1.length} rows)`,
  )

  d.edge('older')
  await sleep(500)
  const page2 = lines()

  ok(
    page2.slice(0, 3).join() === page1.slice(-3).join(),
    'the next page repeats the last 3 rows of the previous one',
  )

  d.edge('newer')
  await sleep(500)

  ok(
    lines().slice(5, 8).join() === page2.slice(0, 3).join(),
    'going back: the reader sees the screen above, and the 3 rows that were at the top of the page just left are still there',
  )
})

test('new messages while a history page is open: no body write, the header counts them', async () => {
  const feed = feedOf(Array.from({ length: 30 }, (_, i) => msg(`m${i + 1}`)))
  const d = createDisplay(
    bridge,
    header(() => 'H'),
    feed,
  )
  d.schedule()
  await sleep(500)
  d.edge('older')
  await sleep(500)
  const n = bodyWrites()
  feed.push(msg('новое'))
  d.schedule()
  await sleep(500)

  ok(
    bodyWrites() === n && head() === 'H · -6 · +1',
    `a new message is not written into the open history page (${head()})`,
  )

  feed.shift() // the oldest leaves a full feed: the place does not move
  d.schedule()
  await sleep(500)

  ok(
    bodyWrites() === n && head() === 'H · -6 · +1',
    'a message dropped from the end does not move it',
  )

  d.follow()
  await sleep(500)

  ok(hint(head()) === 'H ▼' && lines()[0].endsWith('новое'), 'follow shows the new message first')

  d.edge('older')
  await sleep(500)
  feed.clear()
  feed.push(msg('после сброса'))
  d.schedule()
  await sleep(500)

  ok(
    head() === 'H' && lines().length === 1 && lines()[0].includes('после сброса'),
    'after a feed reset the live page is shown',
  )
})

test('the time opens every message; one message needs no "older" hint', async () => {
  const feed = feedOf([msg('привет')])
  const d = createDisplay(
    bridge,
    header(() => 'H'),
    feed,
  )
  d.schedule()
  await sleep(300)

  ok(
    /^\d{1,2}:\d{2}( [AP]M)? Ann: привет$/.test(lines()[0]),
    `a row starts with the time (${lines()[0]})`,
  )

  ok(head() === 'H', 'one message: no "older" hint in the header')
})

test('hint right-aligned in the header', async () => {
  const { rightAligned } = await import('../model/rows')
  const line = rightAligned('#G2TA EN · tap to talk', 'older ▼')

  ok(
    line.endsWith('older ▼') && getTextWidth(line) <= INNER_W && getTextWidth(line) > INNER_W - 12,
    `the hint is at the right edge (${Math.round(getTextWidth(line))} of ${INNER_W} px)`,
  )

  ok(
    rightAligned('x'.repeat(60), 'older ▼') === 'x'.repeat(60),
    'no room: the hint is dropped, the left text stays whole',
  )
})

test('untrusted text', async () => {
  const feed = feedOf(
    Array.from({ length: 5 }, () => msg('\t'.repeat(250) + '\r'.repeat(200) + '​'.repeat(50))),
  )
  const d = createDisplay(
    bridge,
    header(() => 'H'),
    feed,
  )
  d.schedule()
  await sleep(300)

  ok(
    new TextEncoder().encode(body()).length <= 1950 && !/[\t\r]/.test(body()),
    `tabs, carriage returns and zero-width characters cannot grow the page (${body().length} characters)`,
  )
})

test('the battery sits at the right end, left of "older"', async () => {
  const { rightAligned } = await import('../model/rows')
  const line = rightAligned('#ABCD RU · тап — говорить · осталось 40', '85% · старые ▼')
  ok(line.endsWith('85% · старые ▼') && line.startsWith('#ABCD'), 'left status, then the corner')
  ok(getTextWidth(line) <= 556, `fits the header (${Math.round(getTextWidth(line))} px)`)
})

test('the header keeps "older" when the battery does not fit with it, and the left text when nothing does', async () => {
  const { withRight } = await import('../model/rows')
  const left = '#ABCD choose speech model on phone · 8 msgs left'
  const both = withRight(left, '100% · older ▼', 'older ▼', '100%')

  ok(
    both.endsWith('older ▼') && !both.includes('100%'),
    'only "older" fits: it wins over the battery',
  )

  ok(
    withRight('x'.repeat(70), '100%', 'older ▼') === 'x'.repeat(70),
    'nothing fits: the left text stays whole',
  )

  ok(
    withRight('#ABCD EN · tap to talk', '100% · older ▼').endsWith('100% · older ▼'),
    'both fit: both at the right',
  )
})

test('hidden text: blank body, the header counts the messages of others and marks a new one', async () => {
  const feed = feedOf([msg('one'), msg('two')])
  const d = createDisplay(
    bridge,
    header(() => 'H'),
    feed,
    { mine: m => m.name === 'Me', alert: () => true },
  )
  d.schedule()
  await sleep(300)
  d.setHidden(true)
  await sleep(300)
  ok(body().trim() === '' && head().endsWith('hidden'), `blank body, nothing new yet (${head()})`)
  feed.push(msg('mine', 'Me'))
  d.schedule()
  await sleep(300)
  ok(head().endsWith('hidden'), 'my own message is not counted')
  feed.push(msg('hello'))
  d.schedule()
  await sleep(300)

  ok(
    hint(head()).endsWith('● hidden · 1 new'),
    `a message of another is counted and marked (${head()})`,
  )

  d.edge('older')
  await sleep(300)
  ok(body().trim() === '', 'swipes do nothing while hidden')
  d.setHidden(false)
  await sleep(300)

  ok(
    lines()[0].includes('hello') && !head().includes('hidden'),
    'shown again: the newest rows are back, the count is gone',
  )
})

test('hidden text: no mark when the alert is off', async () => {
  const feed = feedOf([msg('one')])
  const d = createDisplay(
    bridge,
    header(() => 'H'),
    feed,
    { alert: () => false },
  )
  d.schedule()
  await sleep(300)
  d.setHidden(true)
  feed.push(msg('two'))
  d.schedule()
  await sleep(300)

  ok(
    hint(head()).endsWith('hidden · 1 new') && !head().includes('●'),
    `counted, not marked (${head()})`,
  )
})
