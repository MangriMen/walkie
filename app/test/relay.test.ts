// Two clients through the real Node relay: encryption, sender tags, dedupe, wrong secret, old-protocol refusal.
// Run: bun test/relay.test.ts (from app/). Starts server-node on port 8795 itself.
import { spawn } from 'node:child_process'
Object.assign(globalThis, {
  window: globalThis,
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})
const { startRelay } = await import('../src/room/relay')
const { deriveRoom, generateSecret } = await import('../src/room/crypto')

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const srv = spawn('node', ['../server-node/src/main.ts'], {
  env: { ...process.env, PORT: '8795', IP_ROOMS_10MIN: '1000', IP_CONNECTS_10MIN: '1000' },
  stdio: 'ignore',
})
await sleep(1500)
const url = 'ws://127.0.0.1:8795'
const secret = generateSecret()
const keys = await deriveRoom(secret, 1000)

function client(k: typeof keys, uid: number, name: string) {
  const got: { uid: number; name: string; text: string }[] = []
  let state = { connected: false, error: '', fatal: false },
    members = 0,
    resets = 0
  const r = startRelay({
    url,
    keys: k,
    key: '',
    uid,
    name,
    onMsg: m => got.push(m),
    onReset: () => resets++,
    onMembers: n => (members = n),
    onState: (connected, error, fatal) => (state = { connected, error, fatal }),
  })
  return { r, got, st: () => state, members: () => members }
}

const ann = client(keys, 11, 'Ann')
await sleep(500)
ok(ann.st().connected && ann.members() === 1, 'Ann joins, alone')
const bob = client(await deriveRoom(secret.toLowerCase().replace(/-/g, ' '), 1000), 22, 'Bob')
await sleep(500)
ok(bob.st().connected && bob.members() === 2, 'Bob joins with the same secret typed differently, sees 2 members')

ok(ann.r.say('Привет от Ann 👋'), 'say returns true when connected')
await sleep(300)
ok(
  bob.got.length === 1 && bob.got[0].text === 'Привет от Ann 👋' && bob.got[0].name === 'Ann' && bob.got[0].uid === 11,
  "Bob reads Ann's message: text, name and real uid come from the ciphertext",
)
ok(ann.got.length === 1 && ann.got[0].text === 'Привет от Ann 👋', 'Ann gets her own echo')

ann.r.say('x'.repeat(900))
await sleep(300)
ok(
  bob.got.length === 3 && bob.got[1].text.length === 500 && bob.got[2].text.length === 400,
  'a long text goes as messages of at most 500 characters, split on the client before encryption',
)

const eve = client(await deriveRoom(generateSecret(), 1000), 33, 'Eve')
await sleep(500)
ok(eve.st().connected && eve.members() === 1 && eve.got.length === 0, 'another secret is another empty room')

// the relay stores only ciphertext
const raw = await new Promise<string[]>(res => {
  const ws = new WebSocket(`${url}/?room=${keys.roomId}`, ['walkie-v2'])
  const out: string[] = []
  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', room: keys.roomId, uid: 1 }))
  ws.onmessage = e => out.push(String(e.data))
  setTimeout(() => (ws.close(), res(out)), 500)
})
ok(
  raw.length === 4 && raw.every(l => !l.includes('Ann') && !l.includes('Привет')) && raw[1].includes('"c":"'),
  'what the relay sends a stranger with the room id has no names or text',
)

// old client (no subprotocol)
const old = await new Promise<string>(res => {
  const ws = new WebSocket(`${url}/?room=${keys.roomId}`)
  let msg = ''
  ws.onmessage = e => (msg = JSON.parse(String(e.data)).message)
  ws.onclose = () => res(msg)
})
ok(old === 'update the app', 'a client without walkie-v2 is told to update')

ann.r.close()
bob.r.close()
eve.r.close()
srv.kill()
console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
