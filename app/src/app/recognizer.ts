// The speech recognizer on the phone: starts the chosen model, restarts it when the choice changes, and reports
// what went wrong to the status line.
import { startLocalStt } from '../asr/localStt'
import type { SttClient } from '../asr/stt'
import { t } from '../shared/i18n'
import { errText } from '../shared/util'
import { langLabel } from '../speech/label'
import type { Ptt } from '../speech/ptt'
import { speech } from '../speech/settings'
import { pageError, state } from './state'
import type { Status } from './status'

export type ModelState = 'loading' | 'ready' | 'failed' | 'missing' | 'unchosen'

export interface RecognizerDeps {
  status: Status
  /** Read when a text or an error arrives: the push-to-talk is created after the recognizer. */
  ptt(): Ptt
}

/**
 * Starting at once matters: the model takes seconds to load, and the glasses BLE round-trips that follow do not
 * depend on it. A text only comes after a recording, but the worker can fail to start before the page and the
 * push-to-talk exist: such an error is held until `ready()` is called.
 */
export function createRecognizer(d: RecognizerDeps) {
  let client: SttClient | null = null
  let modelState: ModelState = 'loading'
  let booted = false
  let early: unknown = null
  let preloaded: ReturnType<typeof startLocalStt> | null = speech.model
    ? startLocalStt(speech.model, speech.whisperLang, text => d.ptt().onText(text), onError)
    : null

  function onError(err: unknown) {
    if (!booted) {
      early = err // shown once the page and the push-to-talk state exist
      return
    }
    d.ptt().fail()
    state.error = () => t('sttError', { err: errText(err) })
    d.status.set({})
    console.error('STT error:', err)
  }

  function start() {
    client?.close()
    client = null
    const model = speech.model
    if (!model) {
      // first run: nothing is chosen yet, the picker on the phone offers a model per language
      preloaded?.close()
      preloaded = null
      modelState = 'unchosen'
      state.error = () => t('pickModel', { chip: t('chooseChip') })
      d.status.set({})
      return
    }
    modelState = 'loading'
    const local = preloaded ?? startLocalStt(model, speech.whisperLang, text => d.ptt().onText(text), onError)
    preloaded = null
    client = local
    local.ready.then(
      () => {
        if (client !== local) return
        modelState = 'ready'
        // the model in use works now: an earlier "download the speech model" / model or STT error is stale
        if (state.error !== pageError) state.error = ''
        d.status.set({})
      },
      err => {
        if (client !== local) return
        const missing = errText(err).includes('not downloaded')
        modelState = missing ? 'missing' : 'failed'
        state.error = missing
          ? () => t('downloadModel', { chip: langLabel(model) })
          : () => t('modelFailed', { err: errText(err) })
        d.status.set({})
      },
    )
  }

  return {
    get client() {
      return client
    },
    get modelState() {
      return modelState
    },
    start,
    /** The page and the push-to-talk exist: report an error that came before. */
    ready() {
      booted = true
      if (early !== null) onError(early)
    },
    /**
     * The speech settings changed the model or its language. A recording or a transcript in flight belongs to
     * the recognizer that is about to go: cancel it like leaving a room does (mic off, back to idle), so the
     * next tap starts a fresh recording instead of being ignored with the mic still on.
     */
    restart() {
      const ptt = d.ptt()
      const cancelled = ptt.phase !== 'idle'
      if (cancelled) ptt.leave()
      start()
      d.status.set({ note: cancelled ? t('recCancelledModel') : '' })
    },
    close: () => client?.close(),
  }
}

export type Recognizer = ReturnType<typeof createRecognizer>
