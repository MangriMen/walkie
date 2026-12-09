// End-to-end test of a relay (Node or Cloudflare) over a real WebSocket. The relay never sees text, so payloads
// here are just opaque base64 strings.
// Usage: node test/e2e.mjs [--url ws://127.0.0.1:8766] [--key KEY] [--only gate]
//   --key   the relay runs with RELAY_KEY=KEY, or set RELAY_KEY in the environment instead of the flag (also tests refusals without/with a wrong key)
//   --only gate   run only the per-IP admission test; start the relay with IP_ROOMS_10MIN=3 for it
//   --only sockets run only the open-sockets-per-IP test (Node relay); start the relay with IP_SOCKETS=3 for it
//   --only idle   run only the dead-socket test; start the relay with IDLE_MS=2000 UNJOINED_MS=1000 for it
//   --only budget run only the per-IP daily message budget test; start a fresh relay with IP_MSGS_DAY=3 for it
//   --only smoke  post-deploy check for a live relay: 2 clients, 1 room, one delivered message; prints SMOKE OK or SMOKE FAIL: <step>: <reason>
// Run the main suite against a relay with generous limits (IP_ROOMS_10MIN=1000 IP_CONNECTS_10MIN=1000).
const arg = n => {
  const i = process.argv.indexOf('--' + n)

  return i > 0 ? process.argv[i + 1] : undefined
}

const base = arg('url') ?? 'ws://127.0.0.1:8766'
const key = arg('key') ?? process.env.RELAY_KEY // the environment keeps the key out of the shell history
const only = arg('only')
let fails = 0

const ok = (cond, what) => {
  if (cond) {
    console.log('ok  ', what)
  } else {
    fails++
    console.log('FAIL', what)
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const room = () => Array.from(crypto.getRandomValues(new Uint8Array(26)), b => ABC[b % 36]).join('')
const payload = n => Buffer.alloc(n).fill(7).toString('base64') // base64 of n bytes
const P = payload(40) // 56 chars, above the minimum

const offer = extra => ['walkie-v2', ...(key ? ['k.' + key] : []), ...(extra ?? [])]

function open(code, { protocols = offer(), noJoin, uid = 1, extra = {} } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base}/?room=${code}`, protocols)
    const q = []
    let wake

    ws.onmessage = e => {
      q.push(JSON.parse(e.data))
      wake?.()
    }

    ws.onerror = () => reject(new Error('socket error'))

    ws.onclose = e => {
      q.push({ type: '_closed', code: e.code })
      wake?.()
    }

    const c = {
      ws,
      q,
      send: o => ws.send(typeof o === 'string' ? o : JSON.stringify(o)),
      async next(ms = 3000) {
        const t0 = Date.now()

        while (!q.length) {
          if (Date.now() - t0 > ms) {
            return null
          }

          await new Promise(r => {
            wake = r
            setTimeout(r, 100)
          })
        }

        return q.shift()
      },
      async all(ms = 400) {
        await sleep(ms)

        return q.splice(0)
      },
    }

    ws.onopen = () => {
      if (!noJoin) {
        c.send({ type: 'join', room: code, uid, ...extra })
      }

      resolve(c)
    }
  })
}

// refused = the relay answers with {type:'error'} and closes with a 44xx code (so the app can show the reason)
const refused = (code, protocols = offer()) =>
  new Promise(res => {
    const ws = new WebSocket(`${base}/?room=${code}`, protocols.length ? protocols : undefined)
    let msg = null
    ws.onerror = () => res('socket error')

    ws.onmessage = e => {
      msg = JSON.parse(e.data)
    }

    ws.onclose = e =>
      res(e.code >= 4400 && e.code < 4500 && msg?.type === 'error' ? msg.message : false)

    ws.onopen = () => setTimeout(() => ws.readyState === 1 && (ws.close(), res(false)), 1500)
  })

// Post-deploy check for a live relay: one fresh room, two clients, one message delivered. Uses 2 connections
// and 1 room, so it fits the default per-IP limits.
async function smoke() {
  const step = async (name, fn) => {
    try {
      return await fn()
    } catch (e) {
      console.log(`SMOKE FAIL: ${name}: ${e?.message ?? e}`)
      process.exit(1)
    }
  }

  const need = (cond, why) => {
    if (!cond) {
      throw new Error(why)
    }
  }

  const R = room()
  const a = await step('connect A', () => open(R, { uid: 1 }))
  const aj = await step('join A', () => a.next(5000))
  await step('joined A', () => need(aj?.type === 'joined', `got ${JSON.stringify(aj)}`))
  const b = await step('connect B', () => open(R, { uid: 2 }))
  const bj = await step('join B', () => b.next(5000))

  await step('joined B', () =>
    need(bj?.type === 'joined' && bj.members === 2, `got ${JSON.stringify(bj)}`),
  )

  a.send({ type: 'say', c: P, cid: 1 })
  const got = await step('delivery', () => b.all(1500))

  await step('delivery', () =>
    need(
      got.some(m => m.type === 'msg' && m.c === P),
      'B did not get the message',
    ),
  )

  a.ws.close()
  b.ws.close()
  console.log('SMOKE OK')
  process.exit(0)
}

if (only === 'smoke') {
  await smoke()
}

if (only === 'gate') {
  const results = []

  for (let i = 0; i < 6; i++) {
    results.push(await refused(room())) // IP_ROOMS_10MIN=3, or 1 with a key (a valid key relaxes per-IP limits 4x)
  }

  ok(
    results.some(r => r && r.startsWith('too many')),
    'one IP cannot open unlimited rooms (readable reason)',
  )

  console.log(fails ? `${fails} FAILED` : 'OK')
  process.exit(fails ? 1 : 0)
}

if (only === 'sockets') {
  // Node relay only (Cloudflare has no such limit): IP_SOCKETS=3, x4 with a valid key
  const cap = key ? 12 : 3
  const held = []

  for (let i = 0; i < cap; i++) {
    held.push(await open(room(), { noJoin: true }))
  }

  const over = await refused(room())

  ok(
    over === 'too many open connections',
    `socket number ${cap + 1} from one IP is refused with a reason (${over})`,
  )

  held[0].ws.close()
  await sleep(300)
  const again = await open(room(), { uid: 5 })
  ok((await again.next())?.type === 'joined', 'a closed socket frees its place')

  for (const c of held) {
    c.ws.close()
  }

  again.ws.close()
  console.log(fails ? `${fails} FAILED` : 'OK')
  process.exit(fails ? 1 : 0)
}

if (only === 'idle') {
  // closed, or closing: the relay sent its close (wrangler dev may leave a socket that never sent a frame half-closed)
  const closed = c => c.q.some(m => m.type === '_closed') || c.ws.readyState >= 2
  const I = room()
  const silent = await open(I, { uid: 1 })
  await silent.next() // joined, then never a frame again (a dead link)
  const lurker = await open(I, { noJoin: true })
  const alive = await open(I, { uid: 3 })
  await alive.next()
  const beat = setInterval(() => alive.send('{"type":"ping"}'), 500)
  await sleep(3500)
  const fresh = await open(I, { uid: 2 }) // a Cloudflare room sweeps when it wakes up for this connection
  const fj = await fresh.next()
  await sleep(500)
  clearInterval(beat)
  ok(closed(silent), 'a joined socket that went silent is closed')
  ok(closed(lurker), 'a socket that never joins is closed')
  ok(!closed(alive), 'a socket that pings stays')
  ok(fj?.type === 'joined' && fj.members === 2, `ghosts do not count as members (${fj?.members})`)
  console.log(fails ? `${fails} FAILED` : 'OK')
  process.exit(fails ? 1 : 0)
}

if (only === 'budget') {
  const want = key ? 8 : 3 // IP_MSGS_DAY=3, or 2 with a key (x4 with a valid key)
  const LIMIT = 'daily limit for your address'
  // two messages, then the socket closes: a Cloudflare room reports what the Gate has not heard of yet on close
  const A = await open(room())
  await A.next()

  for (let i = 1; i <= 2; i++) {
    A.send({ type: 'say', c: payload(40 + i), cid: i })
    await A.next()
  }

  A.ws.close()
  await sleep(500)
  const B = await open(room()) // another room, same IP
  await B.next()
  let sent = 0
  let why
  let sawLimit = false

  for (let i = 1; i <= want && !why; i++) {
    B.send({ type: 'say', c: payload(40 + i), cid: i })
    let m = await B.next()

    while (m?.type === 'limit') {
      sawLimit = m.message === LIMIT // told with the last message the budget allowed
      m = await B.next()
    }

    if (m?.type === 'msg') {
      sent++
    } else {
      why = m?.message
    }

    await sleep(550) // under the per-connection rate (2/s)
  }

  ok(
    sent === want - 2 && why === LIMIT,
    `budget shared across rooms and sockets: ${sent} + 2 of ${want}, then "${why}"`,
  )

  ok(sawLimit, 'the last allowed message is followed by a limit frame')
  B.send('{"type":"ping"}')
  ok((await B.next())?.type === 'pong', 'the refused socket stays open')
  const C = await open(room())
  await C.next()
  C.send({ type: 'say', c: P })
  ok((await C.next())?.message === LIMIT, 'a new connection of that IP is refused at once')
  B.ws.close()
  C.ws.close()
  await sleep(200)
  console.log(fails ? `${fails} FAILED` : 'OK')
  process.exit(fails ? 1 : 0)
}

ok(
  (await refused(room(), [])) === 'update the app',
  'a client without the walkie-v2 subprotocol is told to update',
)

ok(
  (await refused(room(), ['walkie-v1', 'k.whatever'])) === 'update the app',
  'a v1 client (even with a key) gets a readable refusal, not a broken handshake',
)

ok((await refused('bad')) === 'bad room code', 'malformed room code is refused with a reason')
ok((await refused('ABCDEFGH')) === 'bad room code', 'an old 8-character code is refused')

if (key) {
  ok(
    (await refused(room(), ['walkie-v2'])) === 'access denied',
    'no key is refused with a readable reason',
  )

  ok(
    (await refused(room(), ['walkie-v2', 'k.wrong'])) === 'access denied',
    'wrong key is refused with a readable reason',
  )
}

const R = room()
const a = await open(R, { uid: 1 })
const j = await a.next()

ok(
  j?.type === 'joined' && j.room === R && j.epoch && j.members === 1,
  'join -> joined with epoch and member count',
)

a.send({ type: 'say', c: P, cid: 1 })
const m1 = await a.next()

ok(
  m1?.type === 'msg' &&
    m1.id === 1 &&
    m1.c === P &&
    m1.cid === 1 &&
    m1.uid === 1 &&
    !('text' in m1),
  'say is echoed to the sender as an opaque payload with id and cid',
)

a.send({ type: 'say', c: P, cid: 1 })
a.send({ type: 'say', c: payload(41), cid: 2 })
const m2 = await a.next()
ok(m2?.id === 2 && m2.c === payload(41), 'a resend with the same cid is dropped')

const b = await open(R, { uid: 2 })
const bj = await b.next()
ok(bj.members === 2, 'second member sees members = 2')
const am = await a.next()
ok(am?.type === 'members' && am.members === 2, 'the others get the new member count')
const bl = await b.all()
ok(bl.length === 2 && bl[0].id === 1 && bl[1].id === 2, 'a new member gets the backlog')
a.send({ type: 'say', c: payload(42) })
const live = await b.next()
ok(live?.c === payload(42) && live.id === 3, 'live messages reach others')
b.ws.close()
await sleep(200)

ok(
  (await a.all(200)).some(m => m.type === 'members' && m.members === 1),
  'the others hear when a member drops',
)

const c = await open(R, { uid: 2, extra: { lastSeenId: 2, epoch: j.epoch } })
await c.next()
const cb = await c.all()
ok(cb.length === 1 && cb[0].id === 3, 'catch-up after lastSeenId with the same epoch')
c.ws.close()

const e = await open(room())
await e.next()
const wrongRoom = await open(R, { noJoin: true })
wrongRoom.send({ type: 'join', room: 'Z'.repeat(26) })
ok((await wrongRoom.next())?.message === 'bad room code', 'join for another room is refused')
wrongRoom.ws.close()

for (let i = 0; i < 12; i++) {
  e.send({ type: 'say', c: payload(40 + i) })
}

const burst = await e.all(800)

ok(
  burst.some(m => m.message === 'slow down') && burst.filter(m => m.type === 'msg').length <= 7,
  'burst limit: slow down',
)

// join and leave cost tokens too: leave + join on one socket does not refill the burst
const Z = room()
const zz = await open(Z)
await zz.next() // stays, so a leave does not delete the room
const z = await open(Z)
await z.next()

for (let i = 0; i < 2; i++) {
  z.send({ type: 'leave' })
  z.send({ type: 'join', room: Z, uid: 1 })
}

z.send({ type: 'say', c: P })
const zr = await z.all(400)

ok(
  zr.some(m => m.message === 'slow down') && !zr.some(m => m.type === 'msg'),
  'leave + join does not refill the burst',
)

const f = await open(room())
await f.next()

for (let i = 0; i < 40; i++) {
  f.send('junk')
}

ok(
  (await f.all(600)).some(m => m.type === '_closed' && m.code === 4429),
  'a flood of refused frames closes the socket (4429)',
)

const big = await open(room())
await big.next()
big.send({ type: 'say', c: 'y'.repeat(5000) })

ok(
  (await big.all(500)).some(m => m.type === '_closed' && m.code === 1009),
  'oversized frame closes the socket (1009)',
)

const t = await open(room())
await t.next()
t.send({ type: 'say', c: 'A'.repeat(3300) })
const tl = await t.next()

ok(
  tl?.type === 'error' && tl.message === 'message too long',
  'a payload over the limit is refused, not cut',
)

t.send({ type: 'say', c: 'not base64!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!' })
ok((await t.next())?.message === 'bad message', 'a payload that is not base64 is refused')
t.send({ type: 'say', text: 'plain text' })
ok((await t.next())?.message === 'bad message', 'plain text is refused')

// leave deletes the room: a new join gets a new epoch and no history
const L = room()
const l1 = await open(L)
const lj = await l1.next()
l1.send({ type: 'say', c: P })
await l1.next()
l1.send({ type: 'leave' })
await sleep(300)
l1.ws.close()
await sleep(300)
const l2 = await open(L)
const lj2 = await l2.next()

ok(
  lj2.epoch !== lj.epoch && (await l2.all(300)).length === 0,
  'last explicit leave deletes the room (new epoch, no history)',
)

// a socket that connected before the room was deleted must not bring the old history back
const D = room()
const early = await open(D, { noJoin: true })
const d1 = await open(D)
await d1.next()
d1.send({ type: 'say', c: P })
await d1.next()
d1.send({ type: 'leave' })
await sleep(300)
d1.ws.close()
await sleep(300)
const d2 = await open(D)
await d2.next()
early.send({ type: 'join', room: D, uid: 9 })
const back = await early.all(500)

ok(
  back.some(m => m.type === '_closed') ||
    (back.some(m => m.type === 'joined') && !back.some(m => m.type === 'msg')),
  'a socket that predates a deleted room does not resurrect its history',
)

d2.ws.close()

const p = await open(room())
await p.next()
p.send('{"type":"ping"}')
ok((await p.next())?.type === 'pong', 'ping -> pong')

console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
