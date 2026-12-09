// A secret someone made up can be guessed offline by whoever has seen the traffic. This is a small check for the
// obvious cases only (repeats, runs of consecutive characters, keys in a row, common passwords): it can say a secret is
// weak, never that it is strong. The secrets that "New room" makes are not checked.

export type WeakReason = 'weakRepeat' | 'weakSequence' | 'weakKeyboard' | 'weakCommon'

/** Rows of the keyboard, Latin and Russian: neighbours in a row (either way) count as a run. */
const ROWS = [
  '1234567890',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  'йцукенгшщзхъ',
  'фывапролджэ',
  'ячсмитьбю',
]

/** Common passwords and their parts, 6+ characters each (shorter ones would hit random secrets by chance). */
const COMMON = [
  'password',
  'passw0rd',
  'qwerty',
  'iloveyou',
  'letmein',
  'welcome',
  'football',
  'baseball',
  'dragon',
  'master',
  'sunshine',
  'princess',
  'shadow',
  'superman',
  'batman',
  'trustno1',
  'administrator',
  'changeme',
  'secret',
  'helloworld',
  'monkey',
  'whatever',
  'freedom',
  'starwars',
  'pokemon',
  'minecraft',
  'internet',
  'computer',
  'abc123',
  'walkie',
  'talkie',
  'g2walkie',
  'ghbdtn',
  'gfhjkm',
  'parol',
  'privet',
  'пароль',
  'привет',
  'любовь',
  'qazwsx',
  'zaq12wsx',
  'asdfgh',
  'zxcvbn',
  'secretsecret',
  'testtest',
  'user1234',
]

const MAX_PERIOD = 4 // "abcabcabcabc" repeats a unit of up to four characters
const MIN_RUN = 4 // consecutive characters or keys in a row, at least
const SHARE = 0.7 // a secret that is this much runs is weak
const LEFT_OVER = 4 // what may remain of a common password's secret (a year, a digit or two)

/** The secret as typed, without the dashes and spaces that only group it; letters lower-cased, ё as е. */
const fold = (input: string) =>
  Array.from(input.toLowerCase().replace(/ё/g, 'е').replace(/[\s-]/g, ''))

const repeats = (c: string[]) =>
  new Set(c).size <= 3 ||
  Array.from({ length: MAX_PERIOD }, (_, i) => i + 1).some(p =>
    c.every((ch, i) => i < p || ch === c[i - p]),
  )

/** How many characters sit in runs of at least MIN_RUN where each one follows the one before by `near`. */
function covered(c: string[], near: (a: string, b: string) => boolean): number {
  let total = 0
  let run = 1

  for (let i = 1; i <= c.length; i++) {
    if (i < c.length && near(c[i - 1]!, c[i]!)) {
      run++
    } else {
      total += run >= MIN_RUN ? run : 0
      run = 1
    }
  }

  return total
}

const consecutive = (a: string, b: string) => Math.abs(a.codePointAt(0)! - b.codePointAt(0)!) === 1

const inRow = (a: string, b: string) =>
  ROWS.some(
    row => Math.abs(row.indexOf(a) - row.indexOf(b)) === 1 && row.includes(a) && row.includes(b),
  )

/** What is left of the secret after the common passwords are taken out of it. */
function leftOver(text: string): string {
  return [...COMMON].sort((a, b) => b.length - a.length).reduce((s, w) => s.split(w).join(''), text)
}

/** Why the secret is easy to guess, or '' when none of the obvious cases fits. */
export function weakReason(input: string): WeakReason | '' {
  const c = fold(input)

  if (c.length === 0) {
    return ''
  }

  if (repeats(c)) {
    return 'weakRepeat'
  }

  if (covered(c, inRow) >= c.length * SHARE) {
    return 'weakKeyboard'
  }

  if (covered(c, consecutive) >= c.length * SHARE) {
    return 'weakSequence'
  }

  const text = c.join('')
  const rest = leftOver(text)
  const tail = rest.length <= LEFT_OVER || /^\d+$/.test(rest) // a year, a counter

  return rest.length < text.length && tail ? 'weakCommon' : ''
}
