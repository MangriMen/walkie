// Run: bun test/display-slow.test.ts (from app/). The display with a slow glasses link.
Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})
const { createDisplay } = await import('../src/glasses/display')

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// a header that goes A -> B -> A while writes are slow ends on A
{
  const heads: string[] = []
  const bridge: any = {
    textContainerUpgrade: async (c: any) => {
      await sleep(150)
      if (c.containerID === 2) heads.push(c.content)
      return true
    },
  }
  let head = 'A'
  const d = createDisplay(bridge, () => head, [])
  d.schedule()
  await sleep(200) // A is in flight
  head = 'B'
  d.schedule()
  await sleep(200) // B is queued
  head = 'A'
  d.schedule()
  await sleep(900)
  ok(heads.at(-1) === 'A', `header ends on A (${heads.join('>')})`)
}

// a failed write is retried
{
  let calls = 0
  const heads: string[] = []
  const bridge: any = {
    textContainerUpgrade: async (c: any) => {
      if (c.containerID !== 2) return true
      if (++calls === 1) throw new Error('bridge call timed out')
      heads.push(c.content)
      return true
    },
  }
  const d = createDisplay(bridge, () => 'X', [])
  d.schedule()
  await sleep(800)
  ok(heads.at(-1) === 'X', 'a failed header write is retried')
}

console.log(fails ? `FAILED: ${fails}` : 'OK')
process.exit(fails ? 1 : 0)
