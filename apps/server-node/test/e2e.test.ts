// test/e2e.mjs against the Node relay, started here once per scenario with the environment that scenario needs
// (the modes of e2e.mjs each want different limits, and some a relay with nothing in its counters yet).
// The Cloudflare relay is not covered here: it needs `wrangler dev`, see apps/server-cf/README.md.
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { connect, createServer } from 'node:net'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vitest'

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const e2e = fileURLToPath(new URL('../../../test/e2e.mjs', import.meta.url))
const KEY = 'test-key-0123456789'

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)

    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })

const accepts = (port: number) =>
  new Promise<boolean>(resolve => {
    const c = connect(port, '127.0.0.1')
    c.once('connect', () => (c.destroy(), resolve(true)))
    c.once('error', () => resolve(false))
  })

async function waitForPort(port: number, relay: ChildProcess) {
  for (let i = 0; i < 200; i++) {
    if (relay.exitCode !== null) {
      throw new Error(`the relay exited with ${relay.exitCode}`)
    }

    if (await accepts(port)) {
      return
    }

    await new Promise(r => setTimeout(r, 50))
  }

  throw new Error('the relay did not start in 10 s')
}

/** Starts a relay with `env`, runs e2e.mjs with `args` against it, stops the relay. Resolves with e2e's exit code and output. */
async function scenario(env: Record<string, string>, args: string[]) {
  const port = await freePort()
  const relay = spawn(process.execPath, [main], {
    env: { ...process.env, PORT: String(port), ...env },
    stdio: 'ignore',
  })

  try {
    await waitForPort(port, relay)

    return await new Promise<{ code: number; out: string }>(resolve => {
      execFile(
        process.execPath,
        [e2e, '--url', `ws://127.0.0.1:${port}`, ...args],
        (err, stdout, stderr) =>
          resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }),
      )
    })
  } finally {
    relay.kill()
  }
}

const generous = { IP_ROOMS_10MIN: '1000', IP_CONNECTS_10MIN: '1000' }
const scenarios: [string, Record<string, string>, string[]][] = [
  ['the whole protocol, no access key', generous, []],
  ['the whole protocol with an access key', { ...generous, RELAY_KEY: KEY }, ['--key', KEY]],
  ['per-IP room limit', { IP_ROOMS_10MIN: '3' }, ['--only', 'gate']],
  [
    'per-IP room limit with a key (x4)',
    { IP_ROOMS_10MIN: '1', RELAY_KEY: KEY }, // 4 rooms with a key; each accepted socket costs 1.5 s in refused()
    ['--key', KEY, '--only', 'gate'],
  ],
  [
    'dead and unjoined sockets are closed',
    { IDLE_MS: '2000', UNJOINED_MS: '1000' },
    ['--only', 'idle'],
  ],
  ['per-IP daily message budget', { IP_MSGS_DAY: '3' }, ['--only', 'budget']],
  [
    'per-IP daily message budget with a key (x4)',
    { IP_MSGS_DAY: '2', RELAY_KEY: KEY }, // 8 messages with a key; the test sends one per 550 ms
    ['--key', KEY, '--only', 'budget'],
  ],
  ['open sockets per IP', { IP_SOCKETS: '3' }, ['--only', 'sockets']],
  [
    'open sockets per IP with a key (x4)',
    { IP_SOCKETS: '3', RELAY_KEY: KEY },
    ['--key', KEY, '--only', 'sockets'],
  ],
]

describe('e2e against the Node relay', () => {
  for (const [name, env, args] of scenarios) {
    test.concurrent(name, async () => {
      const { code, out } = await scenario(env, args)
      expect(code, out).toBe(0)
      expect(out).not.toMatch(/FAIL/)
    })
  }
})
