// The text of a recording, chunk by chunk (speech/model/transcript.ts): answers in any order, silence, cancel. Run: bun run test from the repo root.
import { expect, test } from 'vitest'

import { createTranscript } from '../src/features/speech/model/transcript'

function setup() {
  const texts: string[] = []

  return { texts, t: createTranscript(text => texts.push(text)) }
}

test('the texts are joined in the order of the chunks once the recording ended and every answer is in', () => {
  const { texts, t } = setup()
  t.begin()
  const a = t.chunk()
  t.silence()
  const b = t.chunk()
  t.take(b)!('world')
  t.end()
  expect(texts, 'the first chunk is still being decoded').toEqual([])
  t.take(a)!('hello')
  expect(texts).toEqual(['hello world'])
})

test('a recording of silence only is told at once, as an empty text', () => {
  const { texts, t } = setup()
  t.begin()
  t.silence()
  t.end()
  expect(texts).toEqual([''])
})

test('an answer to a recording that is over still goes to it, not to the next one', () => {
  const { texts, t } = setup()
  t.begin()
  const old = t.chunk()
  t.end()
  t.begin()
  const now = t.chunk()
  t.take(old)!('late')
  expect(texts).toEqual(['late'])
  t.take(now)!('next')
  t.end()
  expect(texts).toEqual(['late', 'next'])
})

test('cancel drops every request made so far; an id is taken once; an unknown id is dropped', () => {
  const { texts, t } = setup()
  t.begin()
  const a = t.chunk()
  t.cancel()
  expect(t.take(a)).toBeNull()
  t.begin()
  const b = t.chunk()
  expect(t.take(b)).not.toBeNull()
  expect(t.take(b), 'taken already').toBeNull()
  expect(t.take(99)).toBeNull()
  expect(texts).toEqual([])
})
