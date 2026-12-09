import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'

// Two clients through the real Node relay: encryption, sender tags, dedupe, wrong secret, old-protocol refusal.
// Run: bun run test from the repo root. Starts server-node on port 8795 itself.
import { expect, test } from 'vitest'

Object.assign(globalThis, {
  window: globalThis,
  addEventListener() {},
  removeEventListener() {},
  document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' },
  location: { host: 'x' },
})

const { startRelay } = await import('../src/features/room/api/relay')
const { deriveRoom, generateSecret } = await import('../src/features/room/model/crypto')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function waitForPort(port: number, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs

  for (;;) {
    const up = await new Promise<boolean>(res => {
      const sock = connect(port, '127.0.0.1')
      sock.once('connect', () => (sock.destroy(), res(true)))
      sock.once('error', () => (sock.destroy(), res(false)))
    })

    if (up) {
      return
    }

    if (Date.now() > deadline) {
      throw new Error(`relay did not start listening on port ${port} within ${timeoutMs} ms`)
    }

    await sleep(50)
  }
}

test('two clients through the real Node relay', async () => {
  const srv = spawn(
    'node',
    [fileURLToPath(new URL('../../server-node/src/main.ts', import.meta.url))],
    {
      env: { ...process.env, PORT: '8795', IP_ROOMS_10MIN: '1000', IP_CONNECTS_10MIN: '1000' },
      stdio: 'ignore',
    },
  )

  try {
    await waitForPort(8795)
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

    ok(
      bob.st().connected && bob.members() === 2,
      'Bob joins with the same secret typed differently, sees 2 members',
    )

    ok(ann.r.say('Привет от Ann 👋'), 'say returns true when connected')
    await sleep(300)

    ok(
      bob.got.length === 1 &&
        bob.got[0].text === 'Привет от Ann 👋' &&
        bob.got[0].name === 'Ann' &&
        bob.got[0].uid === 11,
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

    ok(
      eve.st().connected && eve.members() === 1 && eve.got.length === 0,
      'another secret is another empty room',
    )

    // the relay stores only ciphertext
    const raw = await new Promise<string[]>(res => {
      const ws = new WebSocket(`${url}/?room=${keys.roomId}`, ['walkie-v2'])
      const out: string[] = []
      ws.onopen = () => ws.send(JSON.stringify({ type: 'join', room: keys.roomId, uid: 1 }))
      ws.onmessage = e => out.push(String(e.data))
      setTimeout(() => (ws.close(), res(out)), 500)
    })

    ok(
      raw.length === 4 &&
        raw.every(l => !l.includes('Ann') && !l.includes('Привет')) &&
        raw[1].includes('"c":"'),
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
  } finally {
    srv.kill()
  }
})
