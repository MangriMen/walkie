// Configuration of the Node relay from the environment (see README.md). A configuration that would put the relay on
// the network without a key, or a key the app cannot send, stops the process here.
//   PORT (8766)  HOST  RELAY_KEY (access key, 16+ characters)  OPEN_RELAY=1 (no key, open to the network; without
//   a key and without it the relay listens on 127.0.0.1 only)  TRUST_PROXY (proxy IPs whose X-Forwarded-For is
//   believed; 1 = loopback)  ALLOWED_ORIGINS (comma list, empty = any)  STATIC_DIR (serve a built page over HTTP)
//   and the limits MAX_ROOM_USERS, MAX_FRAME_BYTES, MAX_CIPHER, MAX_ROOM_MSGS_DAY, IP_CONNECTS_10MIN, IP_ROOMS_10MIN,
//   DAILY_CONNECT_CAP and IP_MSGS_DAY (both off unless set), IP_SOCKETS (open sockets per IP, 50), ...
import { KEY_MIN, KEY_RE, commaList } from '../../relay-core/src/entry.ts'
import { type Limits, limitsFrom } from '../../relay-core/src/limits.ts'
import { plainIp } from './clientIp.ts'

export interface Config {
  port: number
  host: string
  key?: string // RELAY_KEY; unset = no key
  open: boolean // OPEN_RELAY=1: no key, on purpose
  origins: string[]
  proxies: string[] // peers whose X-Forwarded-For is believed
  staticDir?: string
  ipSockets: number // open sockets from one IP (x TRUSTED_FACTOR with a valid access key); the file descriptors are the Node relay's scarce resource
  limits: Limits
}

const positive = (v: string | undefined, fallback: number) =>
  Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : fallback
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost'])

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const key = env.RELAY_KEY || undefined
  const open = env.OPEN_RELAY === '1'
  const limits = nodeLimits(env)
  checkKey(key)
  const host = listenHost(env.HOST, key, open)

  return {
    port: Number(env.PORT ?? 8766),
    host,
    key,
    open,
    origins: commaList(env.ALLOWED_ORIGINS),
    // TRUST_PROXY=1 = a proxy on this machine, or a comma list of their IPs
    proxies:
      env.TRUST_PROXY === '1' ? ['127.0.0.1', '::1'] : commaList(env.TRUST_PROXY).map(plainIp),
    staticDir: env.STATIC_DIR,
    ipSockets: positive(env.IP_SOCKETS, 50),
    limits,
  }
}

/** The limits from the environment, with the two that only a quota needs off unless set. */
function nodeLimits(env: NodeJS.ProcessEnv): Limits {
  const limits = limitsFrom(n => env[n])

  if (!env.DAILY_CONNECT_CAP) {
    limits.dailyConnectCap = Infinity // a shared cap only makes sense for a quota (Cloudflare)
  }

  if (!env.IP_MSGS_DAY) {
    limits.ipMsgsDay = Infinity // the same for the per-IP message budget
  }

  return limits
}

/** A RELAY_KEY the app cannot send as a subprotocol stops the process. */
function checkKey(key: string | undefined) {
  if (key && (key.length < KEY_MIN || !KEY_RE.test(key))) {
    console.error(
      `RELAY_KEY must be ${KEY_MIN}-64 characters of A-Z a-z 0-9 . _ ~ - (the app sends it as a subprotocol)`,
    )

    process.exit(1)
  }
}

/** Where to listen: without a key (and not OPEN_RELAY=1) on this computer only, and HOST may not say otherwise. */
function listenHost(host: string | undefined, key: string | undefined, open: boolean): string {
  if (key || open) {
    return host ?? '0.0.0.0'
  }

  if (host && !LOOPBACK.has(host)) {
    console.error(
      `HOST=${host} without RELAY_KEY: set RELAY_KEY (${KEY_MIN}+ characters) or OPEN_RELAY=1 for a relay open to everyone`,
    )

    process.exit(1)
  }

  console.log(
    'No RELAY_KEY: listening on this computer only. For Wi-Fi/LAN set RELAY_KEY (16+ characters) or OPEN_RELAY=1.',
  )

  return host ?? '127.0.0.1'
}
