// The chosen speech model and the Whisper language: a per-device preference (page localStorage: the origin is stable
// in the QR/LAN modes), and when a change of it needs the recognizer started again. The sheet: speechSettings.ts.
import { BUILTIN, findModel, type ModelInfo } from '../asr/modelStore'
import { load, save } from '../shared/util'

/** The chosen speech model and the Whisper language hint. Changed only by the speech settings. */
export interface SpeechChoice {
  /** null = nothing chosen yet (first run): the picker offers a recommended model per language. */
  model: ModelInfo | null
  /** Whisper can be told the language ('' = detect it); short phrases are detected unreliably. */
  whisperLang: string
}

export interface ChooserDeps {
  /** What loadSpeechChoice() read; changed and saved here. */
  choice: SpeechChoice
  /** The active model, its language or its files changed: start the recognizer again. */
  restart(): void
  /** Draws the sheet again. */
  show(): void
  /** A model was chosen: the sheet's error line (about something else) goes, and the sheet is drawn again. */
  chosen(): void
}

/** The choice saved on the phone. Read before the bridge connects, so the model can start loading early. */
export function loadSpeechChoice(): SpeechChoice {
  return { model: findModel(load('model')) ?? null, whisperLang: load('whisperLang') ?? '' }
}

export function createChooser({ choice, restart, show, chosen }: ChooserDeps) {
  function setModel(m: ModelInfo | null) {
    choice.model = m
    save('model', m?.id ?? '')
  }

  /** From "nothing chosen" or another model to this one (reports "not downloaded" until its files are here). */
  function choose(m: ModelInfo) {
    setModel(m)
    chosen()
    restart()
  }

  return {
    choose,

    /** Another model of the list; the one in use: nothing to restart. */
    select(id: string) {
      const m = findModel(id)

      if (!m || m.id === choice.model?.id) {
        return
      }

      choose(m)
    },

    /** The Whisper language: a restart only while Whisper is in use. */
    setLang(lang: string) {
      if (lang === choice.whisperLang) {
        return
      }

      choice.whisperLang = lang
      save('whisperLang', lang)
      show()

      if (choice.model?.kind === 'whisper') {
        restart()
      }
    },

    /** The files of `id` were deleted: if it is the active model it reports "not downloaded" until fetched again. */
    forgetFiles(id: string) {
      if (id !== choice.model?.id) {
        return
      }

      // an added model is gone from the list with its files: nothing is chosen any more
      if (!BUILTIN.some(b => b.id === id)) {
        setModel(null)
      }

      restart()
    },

    /**
     * At startup, once the models on the phone are known. 0.0.1 never saved the default model (ru-small), so an
     * upgrading user has none chosen but may have it on the phone: keep using it instead of sending them back to the
     * first-run picker (and a 247 MB download).
     */
    settle(onPhone: (id: string) => boolean) {
      if (!choice.model && load('model') === null && onPhone(BUILTIN[0].id)) {
        setModel(BUILTIN[0])
        restart()
      }
    },
  }
}
