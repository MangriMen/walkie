import { describe, expect, it } from 'vitest'

import { generateSecret } from './crypto'
import { weakReason } from './strength'

describe('weakReason', () => {
  it.each([
    ['aaaaaaaaaaaa', 'weakRepeat'],
    ['abcabcabcabc', 'weakRepeat'],
    ['1212-1212-1212', 'weakRepeat'],
    ['qwertyuiop12', 'weakKeyboard'],
    ['йцукенгшщзх1', 'weakKeyboard'],
    ['123456789012', 'weakKeyboard'],
    ['abcdefghijkl', 'weakSequence'],
    ['password1234', 'weakCommon'],
    ['PASS-WORD-PASS-WORD', 'weakCommon'],
    ['iloveyou-letmein', 'weakCommon'],
    ['пароль123456', 'weakCommon'],
  ])('%s is weak: %s', (secret, reason) => {
    expect(weakReason(secret)).toBe(reason)
  })

  it('leaves other secrets alone, whatever they look like', () => {
    for (const s of [
      'correct horse battery staple',
      'K7M2-QX9R-ABCD-1234',
      'пароль комнаты один',
      'masterQ8z!rv7x',
      '839201847362',
      '',
    ]) {
      expect(weakReason(s)).toBe('')
    }
  })

  it('never calls a generated secret weak', () => {
    for (let i = 0; i < 2000; i++) {
      expect(weakReason(generateSecret())).toBe('')
    }
  })
})
