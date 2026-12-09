// End-to-end encryption of room messages. The relay (and Cloudflare) see only the room id and ciphertext.
//
// Everything is derived from one room secret (a generated code or a phrase the users agree on):
//   master   = PBKDF2-HMAC-SHA256(normalized secret, salt "g2-walkie/v2", 600 000 rounds)
//   roomId   = base32(HKDF(master, "room-id"))   what the relay calls the room (26 characters, a hash of the secret)
//   key      = HKDF(master, "msg-key")           AES-256-GCM key
//   tag      = HMAC(HKDF(master, "sender"), uid) the "uid" the relay sees; it hides the real Even uid
//   check    = base32(HKDF(master, "check"))     4 characters shown to everyone in the room, to spot a typo
// The salt is fixed and shared by all rooms: the relay finds a room by its id, so the id must come from the secret
// alone (there is no channel for a per-room salt, and a typed phrase could not carry one). It is domain-separated and
// versioned ("g2-walkie/v2", the same version as the AAD). So a room is as strong as its secret:
//   - a generated code has 80 bits: at ~10^4 guesses/s per high-end GPU (600 000 rounds) it is out of reach;
//   - a typed phrase has only what people put in. The relay (or whoever reads its logs) has the room id and the
//     ciphertext, either one lets it test guesses offline, and the fixed salt lets one guess test every room it has
//     seen and a dictionary be hashed in advance. A phrase from a list of 10^8 common passwords falls in hours on one
//     GPU, three common words (~39 bits) in about a GPU-year. MIN_SECRET counts characters, not entropy.
// Changing the salt, the rounds, a label or the normalization changes every room id and key: a protocol bump (v3 in
// the salt and the AAD), after which old and new clients no longer meet. A per-room salt would not help phrases; a
// memory-hard KDF (v3) or a stricter rule for typed phrases (join form, no bump) would. The test's known answers pin it.
// Message: AES-GCM, random 96-bit IV, AAD "v2|<roomId>", JSON padded with spaces to a multiple of 64 bytes.
// Wire: base64(iv ‖ ciphertext ‖ tag).
//
// PBKDF2 uses WebCrypto when the page is a secure context (fast), otherwise noble (same result, slower).
import { gcm } from '@noble/ciphers/aes.js'
import { randomBytes } from '@noble/ciphers/utils.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js'
import { sha256 } from '@noble/hashes/sha2.js'

export const MIN_SECRET = 12 // characters, after normalizing
export const MAX_SECRET = 64 // characters as typed or scanned (the field stops there, a longer QR text is not a secret)
export const ROUNDS = 600_000
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // Crockford base32: no I, L, O, U
const SALT = new TextEncoder().encode('g2-walkie/v2')
const enc = new TextEncoder()
const dec = new TextDecoder()

export interface RoomKeys {
  roomId: string
  check: string
  /** The sender tag for a real user id (what the relay stores as `uid`). */
  tag(uid: number): number
  encrypt(m: Plain): string
  /** null when the payload is not from this room (wrong secret, damaged or forged). */
  decrypt(c: string): Plain | null
}

export interface Plain {
  u: number // real user id
  n: string // name
  t: string // text
  c: number // client message id (dedupe across resends)
  s: number // sent at, ms
}

/** Text typed or pasted as a secret -> what is hashed. Code-like input (letters, digits, dashes, spaces) is upper-cased
 *  and stripped, and the look-alikes I, L, O read as 1, 1, 0 (the generated codes never contain them). Any other
 *  phrase is lower-cased with its whitespace collapsed, so letter case and double spaces do not matter either. */
export function normalizeSecret(input: string): string {
  const s = input.normalize('NFKC').trim()

  if (!/^[A-Za-z0-9\- ]+$/.test(s)) {
    return s.toLowerCase().replace(/\s+/g, ' ')
  }

  return s.toUpperCase().replace(/[- ]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')
}

export const secretOk = (input: string) => Array.from(normalizeSecret(input)).length >= MIN_SECRET

/** The secret has the shape of a generated one (16 base32 characters, dashes or not): only a hint for the join screen, a
 *  typed secret of this shape is no stronger for it. */
export const looksGenerated = (input: string) =>
  /^[0-9A-HJKMNP-TV-Z]{16}$/.test(normalizeSecret(input))

/** The secret as it is shown and typed: a code (letters, digits, dashes, no spaces) is upper-cased and grouped by four
 *  with dashes, with or without dashes typed; the same secret to normalizeSecret. A phrase or an empty text stays as is. */
export function formatSecret(input: string): string {
  const s = input.trim()

  if (!/^[A-Za-z0-9-]+$/.test(s)) {
    return input
  }

  return s
    .toUpperCase()
    .replace(/-/g, '')
    .replace(/(.{4})(?=.)/g, '$1-')
}

/** A new random secret: 16 Crockford base32 characters (80 bits), shown as XXXX-XXXX-XXXX-XXXX. */
export function generateSecret(): string {
  const b = randomBytes(16)
  let s = ''

  for (let i = 0; i < 16; i++) {
    s += ALPHABET[b[i] & 31]
  }

  return s.replace(/(.{4})(?=.)/g, '$1-')
}

function base32(bytes: Uint8Array, chars: number): string {
  let bits = 0
  let value = 0
  let out = ''

  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8

    while (bits >= 5 && out.length < chars) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }

    value &= (1 << bits) - 1
  }

  if (out.length < chars) {
    out += ALPHABET[(value << (5 - bits)) & 31]
  }

  return out
}

function b64(bytes: Uint8Array): string {
  let s = ''

  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }

  return btoa(s)
}

const unb64 = (s: string) => Uint8Array.from(atob(s), ch => ch.charCodeAt(0))

let usedPath: 'fast' | 'slow' = 'slow' // what the last pbkdf2() really used

/** PBKDF2 through WebCrypto if there is any and it works (an old WebView may have it and still fail), else noble.
 *  Exported for the test that compares the two. */
export async function pbkdf2(
  secret: string,
  rounds: number,
  forceNoble = false,
): Promise<Uint8Array> {
  const subtle = forceNoble ? undefined : globalThis.crypto?.subtle

  if (subtle) {
    try {
      const base = await subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, [
        'deriveBits',
      ])
      const bits = new Uint8Array(
        await subtle.deriveBits(
          { name: 'PBKDF2', hash: 'SHA-256', salt: SALT, iterations: rounds },
          base,
          256,
        ),
      )
      usedPath = 'fast'

      return bits
    } catch (err) {
      console.warn('WebCrypto PBKDF2 failed, using the slow path:', err)
    }
  }

  usedPath = 'slow'

  return pbkdf2Async(sha256, enc.encode(secret), SALT, { c: rounds, dkLen: 32 })
}

const expand = (master: Uint8Array, info: string, length: number) =>
  hkdf(sha256, master, undefined, enc.encode(info), length)

/** How the last key derivation ran: WebCrypto ('fast') or the pure-JS fallback ('slow'), and how long it took. */
export interface CryptoInfo {
  path: 'fast' | 'slow'
  ms: number
}
let lastInfo: CryptoInfo | null = null
export const cryptoInfo = () => lastInfo

/** Derives everything from the secret (0.5-2 s on a phone: do it once per join). */
export async function deriveRoom(secret: string, rounds = ROUNDS): Promise<RoomKeys> {
  const started = performance.now()
  const master = await pbkdf2(normalizeSecret(secret), rounds)
  lastInfo = { path: usedPath, ms: Math.round(performance.now() - started) }
  const roomId = base32(expand(master, 'room-id', 16), 26)
  const key = expand(master, 'msg-key', 32)
  const tagKey = expand(master, 'sender', 32)
  const check = base32(expand(master, 'check', 3), 4)
  const aad = enc.encode(`v2|${roomId}`)

  return {
    roomId,
    check,
    tag(uid) {
      const h = hmac(sha256, tagKey, enc.encode(String(uid)))

      return (
        h[0] * 2 ** 40 + h[1] * 2 ** 32 + h[2] * 2 ** 24 + h[3] * 2 ** 16 + h[4] * 2 ** 8 + h[5]
      ) // 48 bits: a safe integer
    },
    encrypt(m) {
      const plain = enc.encode(JSON.stringify(m))
      const padded = new Uint8Array(Math.ceil(plain.length / 64) * 64).fill(0x20) // spaces: still valid JSON
      padded.set(plain)
      const iv = randomBytes(12)
      const sealed = gcm(key, iv, aad).encrypt(padded)
      const out = new Uint8Array(12 + sealed.length)
      out.set(iv)
      out.set(sealed, 12)

      return b64(out)
    },
    decrypt(c) {
      try {
        const raw = unb64(c)

        if (raw.length < 12 + 16) {
          return null
        }

        const m = JSON.parse(
          dec.decode(gcm(key, raw.subarray(0, 12), aad).decrypt(raw.subarray(12))),
        )
        const ok =
          typeof m?.u === 'number' &&
          typeof m.n === 'string' &&
          typeof m.t === 'string' &&
          typeof m.c === 'number' &&
          typeof m.s === 'number'

        return ok ? (m as Plain) : null
      } catch {
        return null
      }
    },
  }
}
