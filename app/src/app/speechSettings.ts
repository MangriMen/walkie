// Speech settings on the phone: pick the model, download / cancel / delete models, find more on Hugging Face,
// and the Whisper language. The choice is a per-device preference (page localStorage: the origin is stable
// in the QR/LAN modes).
import {
  BUILTIN,
  allModels,
  findModel,
  addCustom,
  isInstalled,
  downloadModel,
  removeModel,
  searchRepos,
  resolveRepo,
  type ModelInfo,
} from '../asr/modelStore'
import type { SpeechActions, SpeechView } from '../ui'
import { errText, load, save } from '../shared/util'
import { t, onI18n } from '../shared/i18n'

/** The chosen speech model and the Whisper language hint. Changed only by the speech settings. */
export interface SpeechChoice {
  /** null = nothing chosen yet (first run): the picker offers a recommended model per language. */
  model: ModelInfo | null
  /** Whisper can be told the language ('' = detect it); short phrases are detected unreliably. */
  whisperLang: string
}

export interface SpeechSettingsDeps {
  /** What loadSpeechChoice() read; the settings change it. */
  choice: SpeechChoice
  /**
   * The active model, its language or its files changed: start the recognizer again (a recording in progress
   * is cancelled first). A model error is cleared once the new recognizer is ready. The status line follows the
   * store the recognizer writes.
   */
  restart(): void
  /** The model sheet on the phone (ui.speech). */
  view: SpeechView
}

/** The choice saved on the phone. Read before the bridge connects, so the model can start loading early. */
export function loadSpeechChoice(): SpeechChoice {
  return { model: findModel(load('model')) ?? null, whisperLang: load('whisperLang') ?? '' }
}

/**
 * Finds out which models are already on the phone and keeps the model sheet (ui.speech) up to date; returns what the
 * sheet asks for (main.ts connects it as the speech intents).
 */
// oxlint-disable-next-line eslint/max-lines-per-function -- a factory: its state and short inner functions live in one closure
export function createSpeechSettings({ choice, restart, view }: SpeechSettingsDeps): SpeechActions {
  const installed = new Set<string>()
  const progress = new Map<string, number>() // 0..1 while downloading
  const aborts = new Map<string, AbortController>()
  let note: string | (() => string) = '' // error line in the sheet; a function, so a language change translates it

  // --- the sheet ---

  function show() {
    view.show(
      allModels().map(m => ({ ...m, installed: installed.has(m.id), progress: progress.get(m.id) ?? null })),
      choice.model?.id ?? null,
      typeof note === 'function' ? note() : note,
      choice.model?.kind === 'whisper' ? choice.whisperLang : null,
    )
  }

  /** Per chunk only the row's bar and text change; the list is rebuilt when the download ends. */
  function showProgress(id: string, fraction: number) {
    progress.set(id, fraction)
    view.progress(id, fraction)
  }

  // --- the choice ---

  function setModel(m: ModelInfo | null) {
    choice.model = m
    save('model', m?.id ?? '')
  }

  /** From "nothing chosen" or another model to this one (reports "not downloaded" until its files are here). */
  function choose(m: ModelInfo) {
    setModel(m)
    note = ''
    show()
    restart()
  }

  /** The active model's files are gone. */
  function forgetFiles(id: string) {
    // an added model is gone from the list with its files: nothing is chosen any more
    if (!BUILTIN.some(b => b.id === id)) {
      setModel(null)
    }

    restart() // reports "model not downloaded" until it is fetched again
  }

  // --- what the sheet asks for ---

  /** First run: the model is chosen and fetched in one tap. */
  function pick(id: string) {
    const m = findModel(id)

    if (!m) {
      return
    }

    choose(m)

    if (!installed.has(m.id)) {
      void download(m.id)
    }
  }

  function select(id: string) {
    const m = findModel(id)

    if (!m || m.id === choice.model?.id) {
      return // the one in use: nothing to restart
    }

    choose(m)
  }

  function setLang(lang: string) {
    if (lang === choice.whisperLang) {
      return
    }

    choice.whisperLang = lang
    save('whisperLang', lang)
    show()

    if (choice.model?.kind === 'whisper') {
      restart()
    }
  }

  async function search(q: string) {
    const known = new Set(allModels().map(m => m.repo.toLowerCase()))

    return (await searchRepos(q)).map(repo => ({ repo, added: known.has(repo.toLowerCase()) }))
  }

  async function add(repo: string) {
    const found = await resolveRepo(repo)
    addCustom(found.info) // no-op for a built-in or already added repo
    show()
  }

  async function remove(id: string) {
    const m = findModel(id)

    if (!m) {
      return
    }

    try {
      await removeModel(m)
      installed.delete(id)
      note = ''

      if (id === choice.model?.id) {
        forgetFiles(id)
      }
    } catch (err) {
      note = () => t('deleteFailed', { err: errText(err) })
    }

    show()
  }

  function cancel(id: string) {
    aborts.get(id)?.abort()
  }

  async function download(id: string) {
    const m = findModel(id)

    if (!m || progress.has(id)) {
      return
    }

    note = ''
    progress.set(id, 0)
    const ac = new AbortController()
    aborts.set(id, ac)
    show()

    try {
      await downloadModel(m, f => showProgress(id, f), ac.signal)
      installed.add(id)

      if (m.id === choice.model?.id) {
        restart() // clears "download the speech model" once it is loaded
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        note = () => t('downloadFailed', { err: errText(err) })
      }
    }

    aborts.delete(id)
    progress.delete(id)
    show()
  }

  // --- start ---

  async function findInstalled() {
    await Promise.all(
      allModels().map(async m => {
        if (await isInstalled(m.id)) {
          installed.add(m.id)
        }
      }),
    )
  }

  // 0.0.1 never saved the default model (ru-small), so an upgrading user has none chosen but may have it on the
  // phone: keep using it instead of sending them back to the first-run picker (and a 247 MB download).
  function settle() {
    if (!choice.model && load('model') === null && installed.has(BUILTIN[0].id)) {
      setModel(BUILTIN[0])
      restart()
    }

    show()
  }

  onI18n(show)
  findInstalled().then(settle, settle)

  return { pick, select, setLang, search, add, remove, cancel, download }
}
