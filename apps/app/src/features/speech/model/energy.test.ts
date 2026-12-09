// Run: bun run test from the repo root. The energy check that drops silent recordings before they are decoded.
import { readFileSync } from 'node:fs'

import { expect, test } from 'vitest'

import { energy } from './energy'

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
const RATE = 16000

/** A 200 Hz tone of `amp` amplitude from `from` to `to` ms. */
interface Tone {
  amp: number
  from: number
  to: number
}

/** `ms` of audio: `amp` * random noise, plus the tone if given. */
function clip(
  ms: number,
  amp: number,
  { amp: tone, from, to }: Tone = { amp: 0, from: 0, to: 0 },
): Uint8Array {
  const n = (RATE * ms) / 1000
  const s = new Int16Array(n)
  let seed = 1

  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const noise = (seed / 0x7fffffff - 0.5) * 2 * amp
    const t = (i / RATE) * 1000
    s[i] = noise + (t >= from && t < to ? tone * Math.sin((2 * Math.PI * 200 * i) / RATE) : 0)
  }

  return new Uint8Array(s.buffer)
}

test('silence and quiet hiss are not speech', () => {
  ok(!energy(clip(1000, 0)).speech, 'digital silence')
  ok(!energy(clip(1000, 60)).speech, 'quiet room noise')

  ok(
    !energy(new Uint8Array(0)).speech && !energy(new Uint8Array(100)).speech,
    'empty or tiny input',
  )
})

test('a short word is speech, even over steady noise', () => {
  ok(energy(clip(500, 30, { amp: 3000, from: 100, to: 400 })).speech, 'a 300 ms word in 0.5 s')

  ok(
    energy(clip(2000, 400, { amp: 4000, from: 800, to: 1000 })).speech,
    'a 200 ms word over loud steady hiss',
  )

  ok(!energy(clip(2000, 400)).speech, 'the same hiss alone is not speech')
})

test('odd byte offset and length do not break it', () => {
  const base = clip(500, 30, { amp: 3000, from: 100, to: 400 })
  const shifted = new Uint8Array(base.length + 1)
  shifted.set(base, 1)

  ok(
    energy(shifted.subarray(1, shifted.length)).speech &&
      energy(base.subarray(0, base.length - 1)).speech,
    'misaligned view and odd length',
  )
})

test('the real Russian sample is speech', () => {
  const wav = readFileSync(
    new URL('../../../../../../tools/wasm/test/ru-sample.wav', import.meta.url),
  )
  const at = wav.indexOf('data') + 8
  const e = energy(new Uint8Array(wav.buffer, wav.byteOffset + at, wav.length - at))
  ok(e.speech, `speech found (loudest ${Math.round(e.peak)}, quiet ${Math.round(e.floor)})`)
})
