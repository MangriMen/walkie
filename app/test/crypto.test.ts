// Run: bun test/crypto.test.ts (from app/). Uses fewer PBKDF2 rounds except for the one real-parameter check.
import { ROUNDS, deriveRoom, generateSecret, normalizeSecret, pbkdf2, secretOk } from '../src/room/crypto'

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}

const s = generateSecret()
ok(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/.test(s), `generated secret has the XXXX-XXXX-XXXX-XXXX shape (${s})`)
ok(secretOk(s) && new Set(Array.from({ length: 50 }, generateSecret)).size === 50, 'generated secrets are valid and distinct')
ok(normalizeSecret(s.toLowerCase().replace(/-/g, ' ')) === normalizeSecret(s), 'case, dashes and spaces do not matter')
ok(normalizeSecret('abcd-OIl0-1234') === 'ABCD01101234', 'I, L, O read as 1, 1, 0')
ok(
  normalizeSecret('Мой  ОБЩИЙ пароль 2026') === 'мой общий пароль 2026',
  'a phrase with other characters: case and spacing do not matter',
)
ok(!secretOk('short') && secretOk('a longer phrase'), 'minimum length')

const R = 1000
const a = await deriveRoom(s, R)
const b = await deriveRoom(s.toLowerCase(), R)
ok(
  a.roomId === b.roomId && /^[0-9A-Z]{26}$/.test(a.roomId) && a.check.length === 4,
  'same secret -> same 26-character room id and check code',
)
ok(a.roomId !== (await deriveRoom(generateSecret(), R)).roomId, 'different secret -> different room id')
ok(
  a.tag(5) === b.tag(5) && a.tag(5) !== a.tag(6) && Number.isSafeInteger(a.tag(5)),
  'sender tag is stable, per user, a safe integer',
)

const m = { u: 42, n: 'Ann', t: 'Привет, мир 👋', c: 7, s: 1700000000000 }
const c1 = a.encrypt(m)
ok(JSON.stringify(b.decrypt(c1)) === JSON.stringify(m), 'a member with the same secret decrypts')
ok(a.encrypt(m) !== c1, 'a fresh IV for every message')
ok((await deriveRoom('some other secret 123', R)).decrypt(c1) === null, 'another secret cannot decrypt')
const raw = atob(c1)
ok(
  a.decrypt(btoa(raw.slice(0, 20) + String.fromCharCode(raw.charCodeAt(20) ^ 1) + raw.slice(21))) === null,
  'a changed byte is detected',
)
ok(a.decrypt('AAAA') === null && a.decrypt('not base64 !!') === null, 'garbage is rejected, not thrown')
const forged = await deriveRoom(s, R)
ok(forged.decrypt(c1) !== null, "decrypt twice works (replay is the caller's business)")

const worst = a.encrypt({ u: 2 ** 52, n: '👋'.repeat(32), t: '👋'.repeat(500), c: 2 ** 40, s: Date.now() })
ok(worst.length <= 3200, `worst case (500 emoji + 32 emoji name) fits MAX_CIPHER: ${worst.length} <= 3200`)
ok(atob(c1).length % 64 === (12 + 16) % 64, 'payload length hides the exact text length (64-byte steps)')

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

console.log(fails ? `${fails} FAILED` : 'OK')
process.exit(fails ? 1 : 0)
