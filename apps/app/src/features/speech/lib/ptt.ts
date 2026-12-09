import type { Phase } from '@/features/status'
import { t } from '@/shared/i18n'
import { createTimers } from '@/shared/utils'

// Push-to-talk on the glasses: a tap starts recording, the next tap stops it and hands the audio to the
// recognizer (on the phone); the text comes back through onText and goes to the room.
//
// Transitions (enter() is the only place the phase changes; leaving a phase cancels its timers, leaving rec switches
// the mic off; "keeps the note" = the phase is told with a null note, the hint in the header stays as it is):
//
//   phase  event                     next  what happens
//   idle   tap, online               rec   mic on, the recognizer begins an utterance, the 2 minute limit starts
//   idle   tap, offline              -     ignored: nothing is recorded that could not be sent
//   rec    tap within 300 ms         idle  a bounce: mic off, the utterance is cancelled, "too short"
//   rec    tap, or the 2 min limit   stt   mic off, the outbox is read, the utterance ends 250 ms later, the watchdog starts
//   rec    cancel                    idle  mic off, the utterance is cancelled, "recording cancelled"
//   rec    leave                     idle  keeps the note: mic off, the utterance is cancelled
//   rec    fail                      idle  keeps the note: mic off
//   stt    tap                       -     ignored (the header says "transcribing…")
//   stt    answer                    idle  sent, or a note: nothing heard, offline, the limit was hit
//   stt    watchdog                  idle  "no answer"; the outbox is kept, a late answer still goes out
//   stt    cancel                    idle  the outbox is dropped, the utterance is cancelled, "recording cancelled"
//   stt    leave                     idle  keeps the note: the outbox is dropped, the utterance is cancelled
//   stt    fail                      idle  keeps the note: the outbox is dropped
//   idle   leave, fail               idle  keeps the note: the outbox is dropped (a late answer goes nowhere)
//   idle   a late answer             -     sent to the room of its own recording; "sent late" in the header
//   rec    a late answer             -     sent to the room of its own recording; the recording is not disturbed
//   stt    a late answer             -     the same: an older recording's text is not the answer to this one
//
// Every recording has a number, handed to the recognizer's begin() and given back with its text: an answer is matched
// to its own recording, never to whichever is going on when it comes.
import type { SttClient } from '../model/stt'

/** Where a transcript goes. say() returns false when it could not be sent (offline). */
export interface Outbox {
  say(text: string): boolean
}

export interface PttDeps {
  /** Glasses microphone on/off (bridge.audioControl). */
  mic(on: boolean): void
  /** The current recognizer: it is replaced when the speech model changes. */
  recognizer(): SttClient | null
  /** The room to send to, read when a recording stops. */
  outbox(): Outbox | null
  /**
   * The phase changed (also after a tap or an answer that only brings a note for the header). `note`: the hint for the
   * header, '' = none, null = leave the hint as it is (leaving a room, a recognizer failure: someone else tells the rest).
   */
  changed(phase: Phase, note: string | null): void
}

export interface Ptt {
  readonly phase: Phase
  /** A tap on the glasses. online = false: do not start a recording that could not be sent. */
  toggle(online: boolean): void
  /** The recognizer's answer for recording `utt` (the number its begin() was given). */
  onText(raw: string, utt: number): void
  /** The recognizer failed: back to idle, mic off. Keeps the hint in the header: the caller tells the rest. */
  fail(): void
  /** Drops a recording in progress or a transcript being made (the glasses menu "cancel"). Nothing is sent. */
  cancel(): void
  /** Leaving the room: drop a recording in progress, stop waiting for a transcript. Keeps the hint in the header: the caller tells the rest. */
  leave(): void
}

/** One recording. */
interface Take {
  /** Its number: the recognizer gives it back with the text. */
  utt: number
  startedAt: number
  /** Stopped by the 2 minute limit, not by a tap. */
  limitHit: boolean
}

/** How a phase is entered. */
interface Change {
  /** A hint for the header ('' = none, null = keep the one that is there). */
  note?: string | null
  /** The recognizer drops the utterance (after the mic is switched off). */
  cancel?: boolean
}

// The last audio frames are still in flight over BLE when the stop tap arrives: close the utterance a bit later.
const TAIL_MS = 250
// Safety net: if the recognizer never answers, unblock the next tap. The wait grows with the recording: a slow model
// on a phone needs more than the length of the audio for a long one (the wasm runs on one thread).
const WATCHDOG_MS = 20000
const WATCHDOG_PER_REC = 2 // x the length of the recording
// A recording shorter than this is a double tap that bounced, not speech: it is dropped without recognizing it. Silence
// in a longer one is caught by the recognizer (speech/model/energy.ts), so a real "да" of half a second goes through.
const MIN_REC_MS = 300
// Slow speech takes a minute or two (a long transcript goes out as several messages). A recording still running after
// this is forgotten about (a mic left on). It is stopped and transcribed like a stop tap, not thrown away.
const MAX_REC_MS = 120000

/**
 * What a model makes of noise: nothing but punctuation, or a single Latin / Cyrillic letter ("с", ".").
 * A single digit ("пять" -> "5") or a single CJK character is a real answer.
 */
export function isNoise(raw: string): boolean {
  const core = raw.replace(/[^\p{L}\p{N}]/gu, '')

  return !core || /^[\p{Script=Latin}\p{Script=Cyrillic}]$/u.test(core)
}

// oxlint-disable-next-line eslint/max-lines-per-function -- the push-to-talk state machine (the table at the top) on one screen: the one enter(), the phase timers and every transition in one closure
export function createPtt(d: PttDeps): Ptt {
  let phase: Phase = 'idle'
  let take: Take = { utt: 0, startedAt: 0, limitHit: false }
  // The recordings waiting for their text, by number, with the outbox captured when each stopped: switching rooms
  // meanwhile must not redirect a text. Kept after the watchdog gives up, so a late answer still goes to the room of
  // its own recording; taken out by the answer; all dropped by cancel, leave and fail.
  const waiting = new Map<number, Outbox | null>()
  // The timers of the current phase: the 2 minute limit (rec), the tail and the watchdog (stt).
  const timers = createTimers()

  /** The only place the phase changes. */
  function enter(next: Phase, { note = '', cancel = false }: Change = {}) {
    timers.clear()

    if (phase === 'rec' && next !== 'rec') {
      d.mic(false)
    }

    if (cancel) {
      d.recognizer()?.cancel()
    }

    phase = next
    d.changed(next, note)
  }

  // --- events ---

  function toggle(online: boolean) {
    if (phase === 'rec') {
      return stop()
    }

    if (phase === 'idle' && online) {
      start()
    }
  }

  function start() {
    d.mic(true)
    take = { utt: take.utt + 1, startedAt: performance.now(), limitHit: false }
    d.recognizer()?.begin(take.utt)
    enter('rec')
    timers.after(MAX_REC_MS, () => stop(true))
  }

  function stop(limitHit = false) {
    const length = performance.now() - take.startedAt

    if (length < MIN_REC_MS) {
      return enter('idle', { note: t('tooShort'), cancel: true })
    }

    take.limitHit = limitHit
    waiting.set(take.utt, d.outbox())
    enter('stt')
    timers.after(TAIL_MS, () => d.recognizer()?.end())

    timers.after(Math.max(WATCHDOG_MS, length * WATCHDOG_PER_REC), () =>
      enter('idle', { note: t('noAnswer') }),
    )
  }

  function text(raw: string, utt: number) {
    // not waited for: cancelled, its room left, or answered already
    if (!waiting.has(utt)) {
      return
    }

    const outbox = waiting.get(utt)
    waiting.delete(utt)
    const said = isNoise(raw) ? '' : raw.trim()
    const sent = said ? (outbox?.say(said) ?? false) : false

    if (phase === 'stt' && utt === take.utt) {
      return enter('idle', { note: answerNote(said, sent) })
    }

    // A late answer (after the watchdog gave up) is still sent, but must not disturb a newer recording.
    if (sent && phase === 'idle') {
      d.changed('idle', t('sentLate')) // the watchdog said "no result" before: correct it
    }
  }

  function answerNote(said: string, sent: boolean): string {
    if (!said) {
      return t('nothingHeard')
    }

    if (!sent) {
      return t('offlineNotSent')
    }

    return take.limitHit ? t('recLimit') : ''
  }

  /** Back to idle; nothing more is sent. */
  function drop(change: Change) {
    waiting.clear()

    // Nothing is going on (the watchdog may have given up already): no timers to clear, no phase to tell.
    if (phase === 'idle') {
      return
    }

    enter('idle', change)
  }

  // --- the public object ---

  return {
    get phase() {
      return phase
    },

    toggle,

    onText: text,

    cancel() {
      if (phase === 'idle') {
        return
      }

      drop({ note: t('recCancelled'), cancel: true }) // the answer, when it comes, is dropped
    },

    fail() {
      drop({ note: null })
    },

    leave() {
      drop({ note: null, cancel: phase !== 'idle' }) // a half-said phrase or a transcript in the making is dropped
    },
  }
}
