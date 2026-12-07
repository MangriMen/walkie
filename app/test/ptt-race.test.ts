// Run: bun test/ptt-race.test.ts (from app/). A transcript that was cancelled or whose room was left is never sent.
const mem = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
})
const { createPtt } = await import('../src/speech/ptt')
const { setLangPref } = await import('../src/shared/i18n')
setLangPref('en')

let fails = 0
const ok = (cond: unknown, what: string) => {
  if (!cond) {
    fails++
    console.log('FAIL', what)
  } else console.log('ok  ', what)
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function rig() {
  const log = { ended: 0, cancelled: 0, said: [] as string[] }
  const ptt = createPtt({
    mic() {},
    recognizer: () => ({ begin() {}, end: () => log.ended++, cancel: () => log.cancelled++, sendPcm() {}, close() {} }) as never,
    outbox: () => ({ say: text => (log.said.push(text), true) }),
    changed() {},
  })
  return { ptt, log }
}
async function recordAndStop(ptt: ReturnType<typeof rig>['ptt']) {
  ptt.toggle(true)
  await sleep(1300) // longer than the minimum recording
  ptt.toggle(true)
}

// leaving the room while the transcript is being made: the late answer goes nowhere
{
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ok(ptt.phase === 'stt', 'waiting for the transcript')
  ptt.leave()
  ok(log.cancelled === 1, 'leave tells the recognizer to drop the transcript')
  ptt.onText('hello from the old room')
  ok(log.said.length === 0, 'a late answer after leave is not sent')
}

// cancel during transcription: the recognizer is told, and the tail timer does not end the utterance
{
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ptt.cancel()
  await sleep(400)
  ok(ptt.phase === 'idle' && log.cancelled === 1 && log.ended === 0, 'cancel in stt: recognizer cancelled, end() never called')
  ptt.onText('cancelled text')
  ok(log.said.length === 0, 'a cancelled transcript is not sent')
}

// cancel right after the stop tap, then a new recording: the old tail timer must not consume the new one
{
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ptt.cancel()
  ptt.toggle(true)
  await sleep(400)
  ok(ptt.phase === 'rec' && log.ended === 0, 'a fast re-tap after cancel starts a clean recording')
  ptt.leave()
}

// the normal path still sends
{
  const { ptt, log } = rig()
  await recordAndStop(ptt)
  ptt.onText('hello there')
  ok(log.said.join() === 'hello there' && ptt.phase === 'idle', 'a normal answer is sent')
}

console.log(fails ? `FAILED: ${fails}` : 'OK')
process.exit(fails ? 1 : 0)
