// The glasses display in its modes (the live page, a history page, hidden text) and on a link that refuses or loses
// writes, with fake timers and a fake bridge; only createDisplay is used. (Paging itself, the "+N" count and the first
// hidden-text checks: glasses.test.ts; header writes racing on a slow link: display-slow.test.ts.)
// Run: bun run test from the repo root.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })

Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})

const { createDisplay } = await import('../lib/display')
const { framed } = await import('@/features/status/model/status')
const { setLangPref } = await import('@/shared/i18n/i18n')
setLangPref('en')

type Msg = { id: number; uid: number; name: string; text: string; ts: number }
interface Write {
  id: number
  content: string
  at: number
  ok: boolean
}
const bytes = (s: string) => new TextEncoder().encode(s).length
const msg = (text: string, name = 'Ann'): Msg => ({
  id: 0,
  uid: name === 'Me' ? 7 : 1,
  name,
  text,
  ts: 0,
})
const long = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    msg(`сообщение номер ${i + 1}, достаточно длинное чтобы занять строку`),
  )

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
    clear() {
      list.length = 0
      generation++
      added = 0
    },
  }
}

type FakeFeed = ReturnType<typeof feedOf>

/** A bridge that answers every write with `answer` (true = written, false = refused, 'throw' = the call failed). */
function rig(feed: FakeFeed, answer: (w: Omit<Write, 'ok'>) => boolean | 'throw' = () => true) {
  const writes: Write[] = []
  const bridge = {
    textContainerUpgrade: async (c: { containerID: number; content: string }) => {
      const w = { id: c.containerID, content: c.content, at: Date.now() }
      const a = answer(w)
      writes.push({ ...w, ok: a === true })

      if (a === 'throw') {
        throw new Error('bridge call timed out')
      }

      return a
    },
    rebuildPageContainer: async () => true,
  }
  let head = 'H'
  const d = createDisplay(
    bridge as never,
    view => ({ ...framed(head, '', view), wakeIn: 0 }), // the header as glassesHeader() builds it, around `head`
    feed,
    { mine: m => m.name === 'Me', alert: () => true },
  )
  const last = (id: number, ok = false) =>
    writes.filter(w => w.id === id && (!ok || w.ok)).at(-1)?.content ?? ''

  return {
    d,
    writes,
    setHead: (h: string) => void (head = h),
    /** The body and the header as the glasses show them (the last write they accepted). */
    body: () => last(1, true),
    head: () => last(2, true).replace(/\s+/g, ' '),
  }
}

const settle = (ms = 500) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('history', () => {
  test('new messages while reading: the place is kept, flipping back goes to the rows above it, the live page shows them first', async () => {
    const feed = feedOf(long(100))
    const { d, body, head } = rig(feed)
    d.schedule()
    await settle()
    d.edge('older')
    await settle()
    d.edge('older')
    await settle()
    const second = body()
    feed.push(msg('новое 1'), msg('новое 2'))
    d.schedule()
    await settle()
    expect(body(), 'the open page is not rewritten').toBe(second)
    expect(head()).toMatch(/ · \+2$/)
    d.edge('newer')
    await settle()
    // "newer" shows the screen above the top of the page left (as without the new messages): its last 3 rows are there
    const rows = (s: string) => s.split('\n')

    expect(rows(body()).slice(5, 8), 'the rows above the place, not the new messages').toEqual(
      rows(second).slice(0, 3),
    )

    expect(body()).not.toContain('новое')
    expect(head()).toMatch(/ · \+2$/)

    for (let i = 0; i < 20 && head().includes(' · -'); i++) {
      d.edge('newer') // flipping back up to the live page
      await settle()
    }

    expect(head()).not.toContain('+')
    expect(body().split('\n')[0]).toMatch(/новое 2$/)
    expect(body().split('\n')).toHaveLength(8)
  })

  test('hiding the text while reading: shown again, it is the live page with the newest first', async () => {
    const feed = feedOf(long(30))
    const { d, body, head } = rig(feed)
    d.schedule()
    await settle()
    d.edge('older')
    await settle()
    expect(head()).toMatch(/^H · -\d+$/)
    d.setHidden(true)
    await settle()
    expect(body()).toBe(' ')
    feed.push(msg('пока скрыто'))
    d.setHidden(false)
    await settle()
    expect(body().split('\n')[0]).toMatch(/пока скрыто$/)
    expect(head()).not.toMatch(/-\d/)
  })

  test('"older" is hinted only when there are rows below the live page, not for any two messages', async () => {
    const feed = feedOf([msg('one'), msg('two')])
    const { d, head } = rig(feed)
    d.schedule()
    await settle()
    expect(head()).not.toContain('older')
    feed.push(...long(8))
    d.schedule()
    await settle()
    expect(head()).toContain('older')
  })

  test('clearing the feed on the live page: an empty body, no "older" hint', async () => {
    const feed = feedOf(long(10))
    const { d, body, head } = rig(feed)
    d.schedule()
    await settle()
    expect(head()).toContain('older')
    feed.clear()
    d.schedule()
    await settle()
    expect(body()).toBe(' ')
    expect(head()).toBe('H')
  })
})

describe('hidden text', () => {
  test('the count grows with each message of another; the mark goes away by itself after 3 s; showing the text resets it', async () => {
    const feed = feedOf([msg('one')])
    const { d, head } = rig(feed)
    d.schedule()
    await settle()
    d.setHidden(true)
    await settle()
    expect(head()).toBe('H · hidden')
    feed.push(msg('two'))
    d.schedule()
    await settle(200)
    expect(head()).toBe('H · ● hidden · 1 new')
    await settle(3000)
    expect(head(), 'the mark is gone, the count stays').toBe('H · hidden · 1 new')
    feed.push(msg('mine', 'Me'), msg('three'))
    d.schedule()
    await settle(200)
    expect(head()).toBe('H · ● hidden · 2 new')
    d.setHidden(false)
    await settle()
    d.setHidden(true)
    await settle()
    expect(head()).toBe('H · hidden')
  })

  test('a feed replaced while hidden (another room, a server reset) is not counted as new; what comes after is', async () => {
    const feed = feedOf([msg('one'), msg('two')])
    const { d, head } = rig(feed)
    d.schedule()
    await settle()
    d.setHidden(true)
    await settle()
    feed.clear()
    feed.push(msg('backlog 1'), msg('backlog 2'))
    d.schedule()
    await settle()
    expect(head()).toBe('H · hidden')
    feed.push(msg('fresh'))
    d.schedule()
    await settle(200)
    expect(head()).toBe('H · ● hidden · 1 new')
  })

  test('the glasses drawn between the clear and the backlog: the backlog is still not new', async () => {
    const feed = feedOf([msg('one'), msg('two')])
    const { d, head } = rig(feed)
    d.schedule()
    await settle()
    d.setHidden(true)
    await settle()
    feed.clear() // leaving the room: the glasses are drawn with an empty feed while the next room connects
    d.schedule()
    await settle()
    feed.push(msg('backlog 1'), msg('backlog 2'))
    d.schedule()
    await settle()
    expect(head()).toBe('H · hidden')
    feed.push(msg('fresh'))
    d.schedule()
    await settle(200)
    expect(head()).toBe('H · ● hidden · 1 new')
  })

  test('the first message of a room counts as new like the rest (an empty feed is not a backlog)', async () => {
    const feed = feedOf([])
    const { d, head } = rig(feed)
    d.schedule()
    await settle()
    d.setHidden(true)
    await settle()
    expect(head()).toBe('H · hidden')
    feed.push(msg('first'))
    d.schedule()
    await settle(200)
    expect(head()).toBe('H · ● hidden · 1 new')
    feed.push(msg('second'))
    d.schedule()
    await settle(200)
    expect(head()).toBe('H · ● hidden · 2 new')
  })

  test('a new menu language (relabel) while hidden: everything is written again, the text stays hidden', async () => {
    const feed = feedOf([msg('one')])
    const { d, writes, body, head } = rig(feed)
    d.schedule()
    await settle()
    d.setHidden(true)
    await settle()
    const bodies = writes.filter(w => w.id === 1).length
    await d.relabel([{ id: 1, name: 'Live' }])
    await settle()
    expect(d.hidden()).toBe(true)
    expect(writes.filter(w => w.id === 1)).toHaveLength(bodies + 1)
    expect(body()).toBe(' ')
    expect(head()).toBe('H · hidden')
  })
})

describe('a link that refuses or loses writes', () => {
  test('a history page whose write failed is written again', async () => {
    const feed = feedOf(long(100))
    let up = true
    const { d, writes, body } = rig(feed, w => up || w.id !== 1 || 'throw')
    d.schedule()
    await settle()
    up = false
    d.edge('older')
    await settle(100)
    const lost = writes.filter(w => w.id === 1 && !w.ok)
    expect(lost).toHaveLength(1)
    up = true
    await settle(1000)
    expect(body(), 'the page the header points at is on the glasses').toBe(lost[0].content)
  })

  test('a refused body is written again with half the budget; later pages keep the smaller budget', async () => {
    const feed = feedOf(long(100))
    const { d, writes, body } = rig(feed, w => w.id !== 1 || bytes(w.content) <= 1200)
    d.schedule()
    await settle()
    d.edge('older')
    await settle()
    const refused = writes.filter(w => w.id === 1 && !w.ok)
    expect(refused).toHaveLength(1)
    expect(bytes(refused[0].content)).toBeGreaterThan(1200)
    expect(bytes(body())).toBeLessThanOrEqual(975)
    expect(bytes(body())).toBeGreaterThan(500)
    d.edge('older')
    await settle()

    expect(
      writes.filter(w => w.id === 1 && !w.ok),
      'no new refusal',
    ).toHaveLength(1)

    expect(bytes(body())).toBeLessThanOrEqual(975)
  })

  test('the budget is halved down to 300 bytes and no further; the write is still tried until it goes through', async () => {
    const feed = feedOf(long(100))
    let accept = false
    const { d, writes, body } = rig(feed, w => w.id !== 1 || accept)
    d.schedule()
    await settle(60_000)
    const tried = writes.filter(w => w.id === 1).map(w => bytes(w.content))
    expect(Math.min(...tried)).toBeGreaterThan(250)
    expect(tried.at(-1)).toBeLessThanOrEqual(300)
    const n = tried.length
    await settle(30_000)
    expect(writes.filter(w => w.id === 1).length, 'still retrying').toBeGreaterThan(n)
    accept = true
    await settle(10_500)
    expect(bytes(body())).toBeGreaterThan(0)
    expect(bytes(body())).toBeLessThanOrEqual(300)
  })

  test('failed writes are retried slower and slower, at most 10 s apart; the newest text is written when the link is back', async () => {
    let up = false
    const { d, writes, setHead, head } = rig(feedOf([msg('one')]), () => up || 'throw')
    d.schedule()
    await settle(120_000)
    const at = writes.filter(w => w.id === 2).map(w => w.at)
    const gaps = at.slice(1).map((t, i) => t - at[i])
    expect(gaps[0]).toBeLessThan(1000)

    expect(
      gaps.every((g, i) => i === 0 || g >= gaps[i - 1]),
      `growing gaps (${gaps.join(', ')})`,
    ).toBe(true)

    expect(Math.max(...gaps)).toBeLessThanOrEqual(10_000)
    expect(gaps.at(-1)).toBeGreaterThanOrEqual(5_000)
    setHead('H2')
    up = true
    await settle(10_500)
    expect(head()).toBe('H2')
  })
})
