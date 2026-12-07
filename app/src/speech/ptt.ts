// Push-to-talk on the glasses: a tap starts recording, the next tap stops it and hands the audio to the
// recognizer (on the phone); the text comes back through onText and goes to the room.
import type { SttClient } from '../asr/stt'
import { t } from '../shared/i18n'

/** rec = the mic is on; stt = waiting for the transcript (one utterance at a time). */
export type Phase = 'idle' | 'rec' | 'stt'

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
  /** The phase changed (also after a tap or an answer that only brings a note for the header; '' = none). */
  changed(phase: Phase, note: string): void
}

export interface Ptt {
  readonly phase: Phase
  /** A tap on the glasses. online = false: do not start a recording that could not be sent. */
  toggle(online: boolean): void
  /** The recognizer's answer. */
  onText(raw: string): void
  /** The recognizer failed: back to idle, mic off. Silent: the caller redraws. */
  fail(): void
  /** Drops a recording in progress or a transcript being made (the glasses menu "cancel"). Nothing is sent. */
  cancel(): void
  /** Leaving the room: drop a recording in progress, stop waiting for a transcript. Silent: the caller redraws. */
  leave(): void
}

// The last audio frames are still in flight over BLE when the stop tap arrives: close the utterance a bit later.
const TAIL_MS = 250
// Safety net: if the recognizer never answers, unblock the next tap. The wait grows with the recording: a slow model
// on a phone needs more than the length of the audio for a long one (the wasm runs on one thread).
const WATCHDOG_MS = 20000
const WATCHDOG_PER_REC = 2 // x the length of the recording
// A recording shorter than this is an accidental tap pair (about a second in practice), not speech: it is dropped
// without recognizing it, because silence makes the models invent words ("Okay."). Tune here if real one-word
// answers get lost.
const MIN_REC_MS = 1200
// Slow speech takes a minute or two (a long transcript goes out as several messages). A recording still running after
// this is forgotten about (a mic left on). It is stopped and transcribed like a stop tap, not thrown away.
const MAX_REC_MS = 120000

export function createPtt(d: PttDeps): Ptt {
  let phase: Phase = 'idle'
  let watchdog: number | undefined
  let startedAt = 0
  let recTimer: number | undefined
  let tailTimer: number | undefined
  let limitHit = false
  // Captured when recording stops: switching rooms meanwhile must not redirect the text.
  let outbox: Outbox | null = null

  const set = (p: Phase, note = '') => {
    phase = p
    d.changed(p, note)
  }

  return {
    get phase() {
      return phase
    },
    toggle: function toggle(online) {
      if (phase === 'stt') return // header says "transcribing…"
      const starting = phase !== 'rec'
      if (starting && !online) return // header says offline; do not record what cannot be sent
      d.mic(starting)
      clearTimeout(recTimer)
      clearTimeout(tailTimer)
      if (starting) {
        startedAt = performance.now()
        limitHit = false
        clearTimeout(watchdog)
        d.recognizer()?.begin()
        set('rec')
        recTimer = window.setTimeout(() => {
          if (phase !== 'rec') return
          limitHit = true
          toggle(true)
        }, MAX_REC_MS)
      } else if (performance.now() - startedAt < MIN_REC_MS) {
        d.recognizer()?.cancel()
        set('idle', t('tooShort'))
      } else {
        tailTimer = window.setTimeout(() => d.recognizer()?.end(), TAIL_MS)
        outbox = d.outbox()
        set('stt')
        const wait = Math.max(WATCHDOG_MS, (performance.now() - startedAt) * WATCHDOG_PER_REC)
        watchdog = window.setTimeout(() => {
          if (phase === 'stt') set('idle', t('noAnswer'))
        }, wait)
      }
    },
    onText(raw) {
      // Nothing but punctuation, or a single Latin / Cyrillic letter ("с", "."), is what a model makes of noise.
      // A single digit ("пять" -> "5") or a single CJK character is a real answer and goes through.
      const core = raw.replace(/[^\p{L}\p{N}]/gu, '')
      const noise = !core || /^[\p{Script=Latin}\p{Script=Cyrillic}]$/u.test(core)
      const text = noise ? '' : raw.trim()
      const sent = text ? outbox?.say(text) : false
      // A late answer (after the watchdog gave up) is still sent, but must not disturb a newer recording.
      if (phase !== 'stt') {
        if (sent && phase === 'idle') d.changed('idle', t('sentLate')) // the watchdog said "no result" before: correct it
        return
      }
      clearTimeout(watchdog)
      set('idle', !text ? t('nothingHeard') : sent ? (limitHit ? t('recLimit') : '') : t('offlineNotSent'))
    },
    cancel() {
      if (phase === 'rec') {
        clearTimeout(recTimer)
        d.mic(false)
        d.recognizer()?.cancel()
        set('idle', t('recCancelled'))
      } else if (phase === 'stt') {
        outbox = null
        clearTimeout(tailTimer)
        d.recognizer()?.cancel() // the answer, when it comes, is dropped
        clearTimeout(watchdog)
        set('idle', t('recCancelled'))
      }
    },
    fail() {
      clearTimeout(recTimer)
      clearTimeout(watchdog)
      clearTimeout(tailTimer)
      if (phase === 'rec') d.mic(false)
      outbox = null
      phase = 'idle'
    },
    leave() {
      clearTimeout(recTimer)
      if (phase === 'rec') d.mic(false)
      if (phase !== 'idle') d.recognizer()?.cancel() // a half-said phrase or a transcript in the making is dropped
      clearTimeout(watchdog)
      clearTimeout(tailTimer)
      outbox = null
      phase = 'idle'
    },
  }
}
