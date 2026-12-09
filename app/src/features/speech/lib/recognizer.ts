import { type AppStore, type State, withError } from '@/features/status'
import { t } from '@/shared/i18n'
import { errText } from '@/shared/utils'

// The speech recognizer on the phone: loads the chosen model, loads it again when the choice changes, and writes what
// went wrong into the store (the phone status line shows it). The push-to-talk listens to it: talk.ts binds them.
//
// The model phases (enter() is the only place the phase changes and the store is told):
//
//   phase     entered when                                   the phone shows
//   unchosen  start() finds no model chosen (first run)      "choose a speech model"
//   loading   start() with a model                           the model's language on the speech chip
//   ready     the model loaded                               nothing: the model and STT errors are cleared
//   missing   the model's files are not on the phone         "download the speech model"
//   failed    the model failed to load, or its worker died   "the speech model failed: ..."
//             after loading (a tap tries again)
//
// start() replaces the model in use: the old one is closed, and its loading, when it ends, reports nothing.
// A recognition error is written into the store at once, also before the page exists (the redraw draws it then).
import { type ModelInfo, NOT_DOWNLOADED } from '../api/modelStore'
import { langLabel } from '../model/label'
import { type LocalStt, startLocalStt } from './localStt'

export type ModelState = 'unchosen' | 'loading' | 'ready' | 'missing' | 'failed'

/** What the recognizer needs to know of a model. */
type Model = Pick<ModelInfo, 'id' | 'kind' | 'lang'>

/** The choice made in the speech settings, read at every start. */
export interface ModelChoice {
  readonly model: Model | null
  /** The Whisper language hint ('' = detect it). */
  readonly whisperLang: string
}

/** Who hears the recognizer's answers (the push-to-talk, bound in talk.ts). */
export interface RecognizerListener {
  /** The transcript of utterance `utt` (the number given to begin()). */
  text(text: string, utt: number): void
  /** Recognition failed while working; the error is already in the store. */
  fail(): void
}

export interface RecognizerDeps {
  store: AppStore
  choice: ModelChoice
}

/** A phase with what the phone is told about it. */
type Phase =
  | { kind: 'unchosen' }
  | { kind: 'loading'; model: Model }
  | { kind: 'ready' }
  | { kind: 'missing'; model: Model }
  | { kind: 'failed'; err: unknown }

/** What the store gets on entering a phase. */
function patchOf(p: Phase, s: State): Partial<State> {
  switch (p.kind) {
    case 'unchosen':
      return {
        modelLabel: '',
        ...withError(s, 'model', () => t('pickModel', { chip: t('chooseChip') })),
      }
    case 'loading':
      return { modelLabel: () => langLabel(p.model) }
    case 'ready':
      // the model in use works now: an earlier "download the speech model" / model or STT error is stale
      return { errors: { ...s.errors, model: '', stt: '' } }
    case 'missing':
      return withError(s, 'model', () => t('downloadModel', { chip: langLabel(p.model) }))
    case 'failed':
      return withError(s, 'model', () => t('modelFailed', { err: errText(p.err) }))
  }
}

export type Recognizer = ReturnType<typeof createRecognizer>

/** Waits for `c` to load and enters what came of it, unless its model is no longer `current()`. */
async function loaded(
  c: LocalStt,
  model: Model,
  current: () => boolean,
  enter: (next: Phase) => void,
) {
  try {
    await c.ready

    if (current()) {
      enter({ kind: 'ready' })
    }
  } catch (err) {
    if (!current()) {
      return
    }

    const missing = errText(err) === NOT_DOWNLOADED
    enter(missing ? { kind: 'missing', model } : { kind: 'failed', err })
  }
}

/**
 * Starts loading the chosen model at once: it takes seconds, and the glasses BLE round-trips that follow do not
 * depend on it.
 */
export function createRecognizer({ store, choice }: RecognizerDeps) {
  let phase: Phase = { kind: 'unchosen' }
  let client: LocalStt | null = null
  let run = 0 // counts the models started and closed: a loading that ends after its model was replaced is ignored
  let listener: RecognizerListener | null = null

  /** The only place the phase changes. */
  function enter(next: Phase) {
    phase = next
    store.set(patchOf(next, store.get()))
  }

  /** Closes the model in use; its loading, still going, reports nothing any more. */
  function stop() {
    client?.close()
    client = null
    run++
  }

  function start() {
    stop()
    const model = choice.model

    if (!model) {
      return enter({ kind: 'unchosen' }) // first run: the picker on the phone offers a model per language
    }

    const mine = run
    const current = () => mine === run // not replaced or closed since
    const c = startLocalStt(
      model,
      choice.whisperLang,
      (text, utt) => listener?.text(text, utt),
      (err, crashed) => failed(err, crashed && current()),
    )
    client = c
    enter({ kind: 'loading', model })
    void loaded(c, model, current, enter)
  }

  /**
   * Recognition failed while working (or the worker could not start). `crashed`: the worker of the model in use died,
   * so a loaded model is gone too: 'failed', and the next tap loads it again (a loading one fails through `ready`).
   */
  function failed(err: unknown, crashed: boolean) {
    listener?.fail()
    store.set(withError(store.get(), 'stt', () => t('sttError', { err: errText(err) })))
    console.error('STT error:', err)

    if (crashed && phase.kind === 'ready') {
      enter({ kind: 'failed', err })
    }
  }

  start()

  return {
    /** The model in use; null when none is chosen. Replaced by every start. */
    get client() {
      return client
    },

    get modelState(): ModelState {
      return phase.kind
    },

    /** The answers go to `l` from now on. */
    listen(l: RecognizerListener) {
      listener = l
    },

    /** Loads the chosen model again: the choice changed, or the last loading failed. */
    start,

    /** The page goes away. */
    close: stop,
  }
}
