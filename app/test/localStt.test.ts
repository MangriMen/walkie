// Run: bun run test from the repo root. A long recording is cut at pauses and decoded phrase by phrase (fake worker).
import { expect, test } from 'vitest'

const sent: { id: number; samples: number }[] = []

let reply: (id: number, text: string) => void = () => {}

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror = null
  constructor() {
    reply = (id, text) => this.onmessage?.({ data: { id, text, ms: 1 } })
  }
  postMessage(r: { kind: string; id: number; pcm?: Int16Array }) {
    if (r.kind === 'create') {
      queueMicrotask(() => this.onmessage?.({ data: { id: 0, ms: 1 } }))
    } else {
      sent.push({ id: r.id, samples: r.pcm!.length })
    }
  }
  terminate() {}
}

Object.assign(globalThis, { Worker: FakeWorker })
const { startLocalStt } = await import('../src/features/speech/lib/localStt')

const ok = (cond: unknown, what: string) => expect(cond, what).toBeTruthy()
const RATE = 16000

/** `ms` of speech-like sound (a 200 Hz tone, 250 ms loud and 50 ms nearly quiet, like syllables) or of silence, s16le. */
const audio = (ms: number, loud: boolean) => {
  const s = new Int16Array((RATE * ms) / 1000)

  if (loud) {
    for (let i = 0; i < s.length; i++) {
      const gain = i % (0.3 * RATE) < 0.25 * RATE ? 1 : 0.02
      s[i] = 3000 * gain * Math.sin((2 * Math.PI * 200 * i) / RATE)
    }
  }

  return new Uint8Array(s.buffer)
}

/** The mic delivers 100 ms frames (3200 bytes). */
const feed = (stt: { sendPcm(c: Uint8Array): void }, pcm: Uint8Array) => {
  for (let at = 0; at < pcm.length; at += 3200) {
    stt.sendPcm(pcm.subarray(at, at + 3200))
  }
}

const rig = () => {
  sent.length = 0
  const texts: string[] = []
  const stt = startLocalStt({ id: 'x', kind: 'transducer' }, '', t => texts.push(t))

  return { stt, texts }
}

test('a long recording is cut at a pause and the first phrase is decoded while the person talks', async () => {
  const { stt, texts } = rig()
  await stt.ready
  stt.begin()
  feed(stt, audio(8000, true))
  ok(sent.length === 0, 'no pause yet: nothing is cut')
  feed(stt, audio(800, false))

  ok(
    sent.length === 1 && Math.abs(sent[0].samples - 8.6 * RATE) < 0.3 * RATE,
    `the pause cuts the first phrase (${sent[0]?.samples} samples)`,
  )

  feed(stt, audio(3000, true))
  stt.end()

  ok(
    sent.length === 2 && sent[1].samples === 3.2 * RATE,
    'the end sends the rest (the last 0.2 s of the pause and the new phrase)',
  )

  reply(sent[1].id, 'second')
  ok(texts.length === 0, 'the text waits for every phrase')
  reply(sent[0].id, 'first')
  ok(texts.join('|') === 'first second', `one text, in speaking order (${texts.join('|')})`)
})

test('a short recording is decoded whole, pauses or not', async () => {
  const { stt, texts } = rig()
  await stt.ready
  stt.begin()
  feed(stt, audio(4000, true))
  feed(stt, audio(1000, false))
  feed(stt, audio(2000, true))
  stt.end()
  ok(sent.length === 1 && sent[0].samples === 7 * RATE, 'one chunk')
  reply(sent[0].id, 'whole')
  ok(texts.join('|') === 'whole', 'one text')
})

test('silence is answered at once without decoding; chunk of silence inside a long one is skipped', async () => {
  const { stt, texts } = rig()
  await stt.ready
  stt.begin()
  feed(stt, audio(3000, false))
  stt.end()
  ok(sent.length === 0 && texts.join('|') === '', 'nothing decoded, an empty text')
  stt.begin()
  feed(stt, audio(7000, true))
  feed(stt, audio(700, false))
  feed(stt, audio(10000, false)) // a long silence at the end: no second request
  stt.end()
  ok(sent.length === 1, `the silent tail is not decoded (${sent.length} requests)`)
  reply(sent[0].id, 'solo')
  ok(texts.at(-1) === 'solo', 'the text of the only phrase')
})

test('cancel drops every phrase; a late answer of a finished recording is still delivered', async () => {
  const { stt, texts } = rig()
  await stt.ready
  stt.begin()
  feed(stt, audio(8000, true))
  feed(stt, audio(800, false))
  stt.cancel()
  reply(sent[0].id, 'dropped')
  ok(texts.length === 0, 'a cancelled phrase is dropped')
  stt.begin()
  feed(stt, audio(3000, true))
  stt.end()
  const late = sent.at(-1)!.id
  stt.begin() // the next recording starts before the answer comes
  reply(late, 'late')
  ok(texts.join('|') === 'late', 'the answer of the previous recording still arrives')
})

test('an odd number of bytes in a frame does not shift the samples', async () => {
  const { stt } = rig()
  await stt.ready
  stt.begin()
  const pcm = audio(3000, true)
  stt.sendPcm(pcm.subarray(0, 3201))
  stt.sendPcm(pcm.subarray(3201))
  stt.end()
  ok(sent.length === 1 && sent[0].samples === 3 * RATE, `no sample lost (${sent[0]?.samples})`)
})
