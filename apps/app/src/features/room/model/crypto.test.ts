// Run: bun run test from the repo root. Uses fewer PBKDF2 rounds except for the one real-parameter check.
import { expect, test } from 'vitest'

import {
  ROUNDS,
  cryptoInfo,
  deriveRoom,
  formatSecret,
  generateSecret,
  looksGenerated,
  normalizeSecret,
  pbkdf2,
  secretOk,
} from './crypto'

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()

test('room crypto', async () => {
  const s = generateSecret()

  ok(
    /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/.test(s),
    `generated secret has the XXXX-XXXX-XXXX-XXXX shape (${s})`,
  )

  ok(
    secretOk(s) && new Set(Array.from({ length: 50 }, generateSecret)).size === 50,
    'generated secrets are valid and distinct',
  )

  ok(
    normalizeSecret(s.toLowerCase().replace(/-/g, ' ')) === normalizeSecret(s),
    'case, dashes and spaces do not matter',
  )

  ok(normalizeSecret('abcd-OIl0-1234') === 'ABCD01101234', 'I, L, O read as 1, 1, 0')

  ok(
    looksGenerated(s) &&
      looksGenerated(s.toLowerCase().replace(/-/g, '')) &&
      !looksGenerated('correct horse battery staple') &&
      !looksGenerated('K7M2-QX9R-ABCD'),
    'only a code of the generated shape looks generated',
  )

  ok(
    normalizeSecret('Мой  ОБЩИЙ пароль 2026') === 'мой общий пароль 2026',
    'a phrase with other characters: case and spacing do not matter',
  )

  ok(
    formatSecret('k7m2qx9rabcd1234') === 'K7M2-QX9R-ABCD-1234' && formatSecret(s) === s,
    'a code gets its dashes, with or without them typed',
  )

  ok(
    formatSecret('k7m2-qx') === 'K7M2-QX' && formatSecret('') === '',
    'a part of a code stays a part',
  )

  ok(
    formatSecret('my phrase 123') === 'my phrase 123' &&
      formatSecret('Мой пароль') === 'Мой пароль',
    'a phrase stays as typed',
  )

  ok(
    normalizeSecret(formatSecret('k7m2qx9rabcd1234')) === normalizeSecret('k7m2qx9rabcd1234'),
    'the grouping does not change the secret',
  )

  ok(!secretOk('short') && secretOk('a longer phrase'), 'minimum length')

  const R = 1000
  const a = await deriveRoom(s, R)
  const b = await deriveRoom(s.toLowerCase(), R)

  ok(
    a.roomId === b.roomId && /^[0-9A-Z]{26}$/.test(a.roomId) && a.check.length === 4,
    'same secret -> same 26-character room id and check code',
  )

  ok(
    a.roomId !== (await deriveRoom(generateSecret(), R)).roomId,
    'different secret -> different room id',
  )

  ok(
    a.tag(5) === b.tag(5) && a.tag(5) !== a.tag(6) && Number.isSafeInteger(a.tag(5)),
    'sender tag is stable, per user, a safe integer',
  )

  const m = { u: 42, n: 'Ann', t: 'Привет, мир 👋', c: 7, s: 1700000000000 }
  const c1 = a.encrypt(m)
  ok(JSON.stringify(b.decrypt(c1)) === JSON.stringify(m), 'a member with the same secret decrypts')
  ok(a.encrypt(m) !== c1, 'a fresh IV for every message')

  ok(
    (await deriveRoom('some other secret 123', R)).decrypt(c1) === null,
    'another secret cannot decrypt',
  )

  const raw = atob(c1)

  ok(
    a.decrypt(
      btoa(raw.slice(0, 20) + String.fromCharCode(raw.charCodeAt(20) ^ 1) + raw.slice(21)),
    ) === null,
    'a changed byte is detected',
  )

  ok(
    a.decrypt('AAAA') === null && a.decrypt('not base64 !!') === null,
    'garbage is rejected, not thrown',
  )

  ok(
    a.decrypt(c1) !== null && a.decrypt(c1) !== null,
    "decrypt twice works (replay is the caller's business)",
  )

  const worst = a.encrypt({
    u: 2 ** 52,
    n: '👋'.repeat(32),
    t: '👋'.repeat(500),
    c: 2 ** 40,
    s: Date.now(),
  })

  ok(
    worst.length <= 3200,
    `worst case (500 emoji + 32 emoji name) fits MAX_CIPHER: ${worst.length} <= 3200`,
  )

  ok(
    atob(c1).length % 64 === (12 + 16) % 64,
    'payload length hides the exact text length (64-byte steps)',
  )

  // Known answers, real parameters. Every other check here is relative (a === b), so a change of the normalization, the
  // salt or an HKDF label would pass them while clients of different versions silently landed in different rooms.
  // If this fails on purpose, that is a protocol break: bump the "v2" in the salt and AAD.
  const kat = await deriveRoom('ABCD-EFGH-JKMN-PQRS')

  ok(
    kat.roomId === 'S38Q9Y2RCFVEYT1A2RBGWCBJRR' &&
      kat.check === '5CF2' &&
      kat.tag(1234567) === 53790494526588,
    'known answer: generated-code secret -> room id, check code, sender tag',
  )

  const katPhrase = await deriveRoom('Мой общий пароль 2026')

  ok(
    katPhrase.roomId === 'F2A6VEQQ9GNKXDGE34EFCRR4EG' &&
      katPhrase.check === 'FKW2' &&
      katPhrase.tag(1234567) === 200950722153843,
    'known answer: a typed phrase (other normalization branch)',
  )

  const katMsg = kat.decrypt(
    'eHXsl0TOXPReqYORYR+l2SI5t32wMebwhTF0LwQlifGYZ0r6BJmxl0L1wWDOHsCYxTtxINAiZelTPA9k2Oe99bKdDVdu5QMBhUlzH3lcyXsdZBPc4ZXjnpEg/dxguetDKLWzOl0sPPn/RoVCXIwyYoY670h8rr7XkrXgOGhLZEjJ2FXU0aG/Av/QfXxhUJTWrGVLMy+tknnGgQLu',
  )

  ok(
    JSON.stringify(katMsg) ===
      JSON.stringify({ u: 1234567, n: 'Ann', t: 'привет', c: 7, s: 1700000000000 }),
    'known answer: a ciphertext made by an earlier build still decrypts',
  )

  // WebCrypto that exists but fails: the same room through the slow path, and the info says which path it was
  {
    const fast = await deriveRoom('ABCD-EFGH-JKMN-PQRS', 1000)
    ok(cryptoInfo()?.path === 'fast', 'the info reports WebCrypto when it was used')
    const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!

    Object.defineProperty(globalThis, 'crypto', {
      value: {
        subtle: {
          importKey: async () => {
            throw new Error('not supported')
          },
        },
      },
      configurable: true,
    })

    const warn = console.warn

    console.warn = () => {}

    try {
      const slow = await deriveRoom('ABCD-EFGH-JKMN-PQRS', 1000)

      ok(
        slow.roomId === fast.roomId && slow.check === fast.check,
        'a failing WebCrypto still gives the same room',
      )

      ok(cryptoInfo()?.path === 'slow', 'and the info says it took the slow path')
    } finally {
      console.warn = warn
      Object.defineProperty(globalThis, 'crypto', real)
    }
  }

  // the WebCrypto and noble paths must agree, with the real number of rounds
  const t0 = performance.now()
  const viaSubtle = await pbkdf2('TEST-SECRET-123456', ROUNDS)
  const t1 = performance.now()
  const viaNoble = await pbkdf2('TEST-SECRET-123456', ROUNDS, true)
  const t2 = performance.now()

  ok(
    Buffer.from(viaSubtle).equals(Buffer.from(viaNoble)),
    `WebCrypto and noble PBKDF2 agree at ${ROUNDS} rounds (subtle ${Math.round(t1 - t0)} ms, noble ${Math.round(t2 - t1)} ms)`,
  )
})
