// Talking: the push-to-talk (speech/ptt.ts) and the recognizer (recognizer.ts), bound to each other here and nowhere
// else. The push-to-talk tells the recognizer when an utterance begins, ends or is dropped; the recognizer answers with
// the text or a failure. Also the rules between them and the store: the phase and its note go to the glasses header,
// a new recording clears the last error, a model change cancels what is being recorded or transcribed.
import { t } from '../shared/i18n'
import { type Outbox, createPtt } from '../speech/ptt'
import { type AppStore, NO_ERRORS, noteOf } from '../state/model'
import type { Recognizer } from './recognizer'

export interface TalkDeps {
  store: AppStore
  recognizer: Recognizer
  /** Glasses microphone on/off (bridge.audioControl). */
  mic(on: boolean): void
}

export type Talk = ReturnType<typeof createTalk>

export function createTalk({ store, recognizer, mic }: TalkDeps) {
  // Where transcripts go: the room, which is created after this (it stops the push-to-talk when it closes), and
  // handed in by sendTo(). Until then nothing can be recorded: the glasses are listened to after the room exists.
  let outbox: Outbox | null = null

  const ptt = createPtt({
    mic,
    recognizer: () => recognizer.client, // the current one: start() replaces it
    outbox: () => outbox,
    changed(phase, note) {
      const cleared = phase === 'rec' ? { errors: NO_ERRORS } : {} // a new recording clears the last error
      const hint = note === null ? {} : { note: noteOf(note) } // null: leave the hint as it is
      store.set({ phase, ...hint, ...cleared })
    },
  })

  recognizer.listen({ text: ptt.onText, fail: ptt.fail })

  /**
   * The speech settings changed the model, its language or its files. A recording or a transcript in flight belongs
   * to the recognizer that is about to go: cancel it like leaving a room does (mic off, back to idle), so the next tap
   * starts a fresh recording instead of being ignored with the mic still on.
   */
  function restartRecognizer() {
    const busy = ptt.phase !== 'idle'

    if (busy) {
      ptt.leave()
    }

    recognizer.start()

    if (busy) {
      store.set({ note: noteOf(t('recCancelledModel')) })
    }
  }

  return {
    ptt,

    /** Transcripts go to `room` from now on. */
    sendTo(room: Outbox) {
      outbox = room
    },

    restartRecognizer,
  }
}
