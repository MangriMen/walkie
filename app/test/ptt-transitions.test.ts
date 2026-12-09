// The push-to-talk state machine, transition by transition, with fake timers: what each event does in each phase, what
// the mic and the recognizer are told, which note the header gets, where the transcript goes. Only the public interface
// of createPtt is used. (Timing of the watchdog: ptt-timing.test.ts; races with cancel and leave: ptt-race.test.ts.)
// Run: bun run test from the repo root.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

const { createPtt } = await import('../src/features/speech/lib/ptt')
const { setLangPref, t } = await import('../src/shared/i18n/i18n')
setLangPref('en')

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** The number of the last recording begun: the recognizer gives it back with the text. */
let utt = 0

/** A push-to-talk with every call to its dependencies written to one log, in order. */
/** How the log shows the note of a phase change: nothing for none, the text, or a mark for "keep the note". */
function describeNote(note: string | null): string {
  if (note === null) {
    return ' (note kept)'
  }

  return note ? ` ${note}` : ''
}

function rig() {
  const log: string[] = []
  const said: { room: string; text: string }[] = []
  let online = true
  let room = 'A'
  const recognizer = {
    begin: (n: number) => void ((utt = n), log.push('begin')),
    end: () => void log.push('end'),
    cancel: () => void log.push('cancel'),
    sendPcm() {},
    close() {},
  }
  const ptt = createPtt({
    mic: on => void log.push(on ? 'mic on' : 'mic off'),
    recognizer: () => recognizer,
    outbox: () => {
      const to = room // the room as it was when the outbox was asked for

      return { say: text => online && (said.push({ room: to, text }), true) }
    },
    changed: (phase, note) => void log.push(`changed ${phase}${describeNote(note)}`),
  })
  const mics = () => log.filter(l => l.startsWith('mic'))

  return {
    ptt,
    log,
    said,
    mics,
    setOnline: (v: boolean) => void (online = v),
    setRoom: (r: string) => void (room = r),
    /** Starts a recording, lets it run for `ms`, and stops it with the second tap. */
    record(ms = 1000) {
      ptt.toggle(true)
      vi.advanceTimersByTime(ms)
      ptt.toggle(true)
    },
  }
}

describe('idle', () => {
  test('a tap while online starts recording: mic on, the recognizer begins an utterance, the phase is told', () => {
    const { ptt, log } = rig()
    ptt.toggle(true)
    expect(ptt.phase).toBe('rec')
    expect(log).toEqual(['mic on', 'begin', 'changed rec'])
  })

  test('a tap while offline is ignored: nothing is recorded that could not be sent', () => {
    const { ptt, log } = rig()
    ptt.toggle(false)
    vi.advanceTimersByTime(200_000)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual([])
  })

  test('cancel, leave and fail with nothing going on do nothing', () => {
    const { ptt, log } = rig()
    ptt.cancel()
    ptt.leave()
    ptt.fail()
    vi.advanceTimersByTime(200_000)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual([])
  })
})

describe('rec', () => {
  test('a stop tap within 300 ms is a bounce: back to idle, "too short", the utterance is cancelled, never ended', () => {
    const { ptt, log, said } = rig()
    ptt.toggle(true)
    vi.advanceTimersByTime(299)
    log.length = 0
    ptt.toggle(true)
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['mic off', 'cancel', `changed idle ${t('tooShort')}`])
    vi.advanceTimersByTime(200_000)
    expect(log, 'no end, no watchdog, no limit later').toHaveLength(3)
    expect(said).toEqual([])
  })

  test('a stop tap at 300 ms or later: transcribing, mic off at once, the utterance ends 250 ms later', () => {
    const { ptt, log } = rig()
    ptt.toggle(true)
    vi.advanceTimersByTime(300)
    log.length = 0
    ptt.toggle(true)
    expect(ptt.phase).toBe('stt')
    expect(log).toEqual(['mic off', 'changed stt'])
    vi.advanceTimersByTime(249)
    expect(log, 'the last BLE frames are still on their way').not.toContain('end')
    vi.advanceTimersByTime(1)
    expect(log.filter(l => l === 'end')).toHaveLength(1)
  })

  test('the watchdog after a stop tap waits max(20 s, 2 x the recording)', () => {
    const { ptt, log, record } = rig()
    record(15_000) // 2 x 15 s = 30 s > 20 s
    vi.advanceTimersByTime(29_999)
    expect(ptt.phase).toBe('stt')
    vi.advanceTimersByTime(1)
    expect(ptt.phase).toBe('idle')
    expect(log.at(-1)).toBe(`changed idle ${t('noAnswer')}`)
  })

  test('the 2 minute limit stops the recording like a stop tap; a sent transcript then says so in the header', () => {
    const { ptt, log, said } = rig()
    ptt.toggle(true)
    log.length = 0
    vi.advanceTimersByTime(119_999)
    expect(ptt.phase).toBe('rec')
    vi.advanceTimersByTime(1)
    expect(ptt.phase).toBe('stt')
    expect(log).toEqual(['mic off', 'changed stt'])
    vi.advanceTimersByTime(250)
    expect(log.at(-1)).toBe('end')
    ptt.onText('a long story', utt)
    expect(said.map(s => s.text)).toEqual(['a long story'])
    expect(log.at(-1)).toBe(`changed idle ${t('recLimit')}`)
  })

  test('the limit note is only for the recording that hit it; nothing heard after the limit says "nothing heard"', () => {
    const { ptt, log, record } = rig()
    ptt.toggle(true)
    vi.advanceTimersByTime(120_000)
    ptt.onText('...', utt)
    expect(log.at(-1)).toBe(`changed idle ${t('nothingHeard')}`)
    record()
    ptt.onText('next one', utt)
    expect(log.at(-1), 'a normal recording after the limit: no note').toBe('changed idle')
  })

  test('cancel: back to idle, "recording cancelled", mic off, the utterance is cancelled; the limit never fires', () => {
    const { ptt, log } = rig()
    ptt.toggle(true)
    vi.advanceTimersByTime(1000)
    log.length = 0
    ptt.cancel()
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['mic off', 'cancel', `changed idle ${t('recCancelled')}`])
    vi.advanceTimersByTime(200_000)
    expect(log).toHaveLength(3)
  })

  test('a tap while transcribing is ignored', () => {
    const { ptt, log, record } = rig()
    record()
    log.length = 0
    ptt.toggle(true)
    ptt.toggle(false)
    expect(ptt.phase).toBe('stt')
    expect(log).toEqual([])
  })
})

describe('stt', () => {
  test('the answer: sent, back to idle with no note', () => {
    const { ptt, log, said, record } = rig()
    record()
    ptt.onText('  hello there  ', utt)

    expect(
      said.map(s => s.text),
      'trimmed',
    ).toEqual(['hello there'])

    expect(ptt.phase).toBe('idle')
    expect(log.at(-1)).toBe('changed idle')
  })

  test.each([
    ['', 'nothingHeard'],
    ['   ', 'nothingHeard'],
    ['?!', 'nothingHeard'],
  ] as const)('an answer %j: nothing sent, back to idle with "%s"', (text, note) => {
    const { ptt, log, said, record } = rig()
    record()
    ptt.onText(text, utt)
    expect(said).toEqual([])
    expect(ptt.phase).toBe('idle')
    expect(log.at(-1)).toBe(`changed idle ${t(note)}`)
  })

  test('an answer that cannot be sent (offline): back to idle with "offline, not sent"', () => {
    const { ptt, log, said, record, setOnline } = rig()
    record()
    setOnline(false)
    ptt.onText('hello', utt)
    expect(said).toEqual([])
    expect(log.at(-1)).toBe(`changed idle ${t('offlineNotSent')}`)
  })

  test('no room to send to when the recording stopped: "offline, not sent"', () => {
    const log: string[] = []
    const ptt = createPtt({
      mic() {},
      recognizer: () => ({
        begin: (n: number) => void (utt = n),
        end() {},
        cancel() {},
        sendPcm() {},
        close() {},
      }),
      outbox: () => null,
      changed: (_, note) => void log.push(note ?? ''),
    })
    ptt.toggle(true)
    vi.advanceTimersByTime(1000)
    ptt.toggle(true)
    ptt.onText('hello', utt)
    expect(ptt.phase).toBe('idle')
    expect(log.at(-1)).toBe(t('offlineNotSent'))
  })

  test('cancel: idle, "recording cancelled", the utterance is cancelled and never ended; a late answer is dropped silently', () => {
    const { ptt, log, said, record } = rig()
    record()
    log.length = 0
    ptt.cancel()
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['cancel', `changed idle ${t('recCancelled')}`])
    vi.advanceTimersByTime(200_000)
    ptt.onText('the answer comes anyway', utt)
    expect(said).toEqual([])
    expect(log, 'no end, no watchdog note, no "sent late"').toHaveLength(2)
  })

  test('after the watchdog: a late noise answer or a late answer that cannot be sent changes nothing', () => {
    const { ptt, log, said, record, setOnline } = rig()
    record()
    vi.advanceTimersByTime(20_000)
    expect(log.at(-1)).toBe(`changed idle ${t('noAnswer')}`)
    const before = log.length
    ptt.onText('.', utt)
    setOnline(false)
    ptt.onText('hello', utt)
    expect(said).toEqual([])
    expect(log).toHaveLength(before)
  })
})

describe('leave and fail keep the note of the header', () => {
  test('leave while recording: mic off, the utterance is cancelled, idle is told without a note; the limit never fires', () => {
    const { ptt, log } = rig()
    ptt.toggle(true)
    vi.advanceTimersByTime(1000)
    log.length = 0
    ptt.leave()
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['mic off', 'cancel', 'changed idle (note kept)'])
    vi.advanceTimersByTime(200_000)
    expect(log).toEqual(['mic off', 'cancel', 'changed idle (note kept)'])
  })

  test('leave while transcribing: the utterance is cancelled, not ended; the late answer goes nowhere; no watchdog note', () => {
    const { ptt, log, said, record } = rig()
    record()
    log.length = 0
    ptt.leave()
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['cancel', 'changed idle (note kept)'])
    vi.advanceTimersByTime(200_000)
    ptt.onText('from the old room', utt)
    expect(said).toEqual([])
    expect(log).toEqual(['cancel', 'changed idle (note kept)'])
  })

  test('fail while recording: mic off, idle is told without a note; the limit never fires', () => {
    const { ptt, log } = rig()
    ptt.toggle(true)
    log.length = 0
    ptt.fail()
    expect(ptt.phase).toBe('idle')
    expect(log).toEqual(['mic off', 'changed idle (note kept)'])
    vi.advanceTimersByTime(200_000)
    expect(log).toEqual(['mic off', 'changed idle (note kept)'])
  })

  test('fail while transcribing: idle, the utterance is not ended, the late answer is not sent, idle is told without a note', () => {
    const { ptt, log, said, record } = rig()
    record()
    log.length = 0
    ptt.fail()
    expect(ptt.phase).toBe('idle')
    vi.advanceTimersByTime(200_000)
    ptt.onText('hello', utt)
    expect(said).toEqual([])
    expect(log).toEqual(['changed idle (note kept)'])
  })

  test('after leave or fail the next tap starts a clean recording', () => {
    const { ptt, log, record } = rig()
    record()
    ptt.leave()
    ptt.toggle(true)
    expect(ptt.phase).toBe('rec')
    ptt.fail()
    log.length = 0
    ptt.toggle(true)
    expect(log).toEqual(['mic on', 'begin', 'changed rec'])
  })
})

describe('the outbox', () => {
  test('is read when the recording stops: switching rooms afterwards does not redirect the transcript', () => {
    const { ptt, said, record, setRoom } = rig()
    record()
    setRoom('B')
    ptt.onText('for A', utt)
    expect(said).toEqual([{ room: 'A', text: 'for A' }])
  })

  test('is not read when the recording starts: a room switched to while recording gets it', () => {
    const { ptt, said, setRoom } = rig()
    ptt.toggle(true)
    setRoom('B')
    vi.advanceTimersByTime(1000)
    ptt.toggle(true)
    ptt.onText('for B', utt)
    expect(said).toEqual([{ room: 'B', text: 'for B' }])
  })

  test('a late answer goes to the room of its own recording', () => {
    const { ptt, said, record, setRoom } = rig()
    record()
    vi.advanceTimersByTime(20_000) // the watchdog gave up
    setRoom('B')
    ptt.onText('late, for A', utt)
    expect(said).toEqual([{ room: 'A', text: 'late, for A' }])
  })

  // Was a bug: an answer was not tied to its recording; the late text of A that came while B was being transcribed was
  // taken as B's answer, sent to B's room, and ended B's wait.
  test('a late answer while a newer recording is transcribed goes to its own room and does not end the newer one', () => {
    const { ptt, log, said, record, setRoom } = rig()
    record()
    const a = utt
    vi.advanceTimersByTime(20_000) // the watchdog gave up on A
    setRoom('B')
    record()
    const b = utt
    const before = log.length
    ptt.onText('late, for A', a)
    expect(said).toEqual([{ room: 'A', text: 'late, for A' }])
    expect(ptt.phase, 'B is still being transcribed').toBe('stt')
    expect(log, 'nothing told: B is not disturbed').toHaveLength(before)
    ptt.onText('for B', b)
    expect(said.at(-1)).toEqual({ room: 'B', text: 'for B' })
    expect(log.at(-1)).toBe('changed idle')
  })

  test('a recording is answered once: a second text for it is dropped', () => {
    const { ptt, log, said, record } = rig()
    record()
    ptt.onText('hello', utt)
    const before = log.length
    ptt.onText('hello again', utt)
    expect(said.map(s => s.text)).toEqual(['hello'])
    expect(log).toHaveLength(before)
  })
})

describe('the noise filter', () => {
  test.each(['', '...', ' - ', '?', 'a', 'Z.', 'с', 'Ы!', '«я»'])('%j is noise: not sent', text => {
    const { ptt, said, record } = rig()
    record()
    ptt.onText(text, utt)
    expect(said).toEqual([])
  })

  test.each(['5', '42', '你', '日本', 'ok', 'Да.', 'no!'])('%j is an answer: sent', text => {
    const { ptt, said, record } = rig()
    record()
    ptt.onText(text, utt)
    expect(said.map(s => s.text)).toEqual([text])
  })
})

describe('the mic is switched off exactly once after any way out of a recording', () => {
  const exits = {
    'a bounce tap': (r: ReturnType<typeof rig>) => {
      vi.advanceTimersByTime(100)
      r.ptt.toggle(true)
    },
    'a stop tap': (r: ReturnType<typeof rig>) => {
      vi.advanceTimersByTime(1000)
      r.ptt.toggle(true)
    },
    'the 2 minute limit': () => vi.advanceTimersByTime(120_000),
    cancel: (r: ReturnType<typeof rig>) => r.ptt.cancel(),
    leave: (r: ReturnType<typeof rig>) => r.ptt.leave(),
    fail: (r: ReturnType<typeof rig>) => r.ptt.fail(),
  }

  test.each(Object.keys(exits) as (keyof typeof exits)[])('%s', exit => {
    const r = rig()
    r.ptt.toggle(true)
    exits[exit](r)
    expect(r.ptt.phase).not.toBe('rec')
    // whatever comes next, the mic is not touched again
    r.ptt.cancel()
    r.ptt.onText('hello', utt)
    vi.advanceTimersByTime(300_000)
    r.ptt.leave()
    r.ptt.fail()
    expect(r.mics()).toEqual(['mic on', 'mic off'])
  })
})
