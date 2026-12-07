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
import { setProgress, setSpeech, setSpeechHandler } from '../ui'
import { errText } from '../shared/util'
import { t, onI18n } from '../shared/i18n'

function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

// null = nothing chosen yet (first run): the picker offers a recommended model per language
let active: ModelInfo | null = findModel(load('model')) ?? null
// Whisper can be told the language ('' = detect it); short phrases are detected unreliably
let whisperLang = load('whisperLang') ?? ''

/** The chosen speech model and the Whisper language hint. Read at import, so recognition can start early. */
export const speech = {
  get model(): ModelInfo | null {
    return active
  },
  get whisperLang(): string {
    return whisperLang
  },
}

export interface SpeechHooks {
  /**
   * The active model, its language or its files changed: start the recognizer again (a recording in progress
   * is cancelled first). A model error is cleared once the new recognizer is ready.
   */
  restart(): void
  /** Something the status line shows may have changed. */
  refresh(): void
}

const installed = new Set<string>()
const progress = new Map<string, number>() // 0..1 while downloading
const aborts = new Map<string, AbortController>()
let note: string | (() => string) = '' // error line in the sheet; a function, so a language change translates it

function show() {
  setSpeech(
    allModels().map(m => ({ ...m, installed: installed.has(m.id), progress: progress.get(m.id) ?? null })),
    active?.id ?? null,
    typeof note === 'function' ? note() : note,
    active?.kind === 'whisper' ? whisperLang : null,
  )
}

/** Wires the settings sheet (ui/models.ts) and finds out which models are already on the phone. */
export function mountSpeechSettings(hooks: SpeechHooks) {
  setSpeechHandler({
    pick(id) {
      // first run: the model is chosen and fetched in one tap
      const m = findModel(id)
      if (!m) return
      active = m
      save('model', m.id)
      note = ''
      show()
      hooks.restart() // from "nothing chosen" to this model (reports "not downloaded" until the download ends)
      hooks.refresh()
      if (!installed.has(m.id)) void this.download(m.id)
    },
    select(id) {
      const m = findModel(id)
      if (!m || m.id === active?.id) return // the one in use: nothing to restart
      active = m
      save('model', active.id)
      note = ''
      show()
      hooks.restart()
      hooks.refresh()
    },
    setLang(lang) {
      if (lang === whisperLang) return
      whisperLang = lang
      save('whisperLang', lang)
      show()
      if (active?.kind === 'whisper') hooks.restart()
    },
    async search(q) {
      const known = new Set(allModels().map(m => m.repo.toLowerCase()))
      return (await searchRepos(q)).map(repo => ({ repo, added: known.has(repo.toLowerCase()) }))
    },
    async add(repo) {
      const found = await resolveRepo(repo)
      addCustom(found.info) // no-op for a built-in or already added repo
      show()
    },
    async remove(id) {
      const m = findModel(id)
      if (!m) return
      try {
        await removeModel(m)
        installed.delete(id)
        note = ''
        if (id === active?.id) {
          // an added model is gone from the list with its files: nothing is chosen any more
          if (!BUILTIN.some(b => b.id === id)) {
            active = null
            save('model', '')
          }
          hooks.restart() // reports "model not downloaded" until it is fetched again
        }
      } catch (err) {
        note = () => t('deleteFailed', { err: errText(err) })
      }
      show()
      hooks.refresh()
    },
    cancel(id) {
      aborts.get(id)?.abort()
    },
    async download(id) {
      const m = findModel(id)
      if (!m || progress.has(id)) return
      note = ''
      progress.set(id, 0)
      const ac = new AbortController()
      aborts.set(id, ac)
      show()
      try {
        // per chunk only the row's bar and text change; the list is rebuilt when the download ends
        await downloadModel(m, f => (progress.set(id, f), setProgress(id, f)), ac.signal)
        installed.add(id)
        if (m.id === active?.id) hooks.restart() // clears "download the speech model" once it is loaded
      } catch (err) {
        if (!ac.signal.aborted) note = () => t('downloadFailed', { err: errText(err) })
      }
      aborts.delete(id)
      progress.delete(id)
      show()
      hooks.refresh()
    },
  })
  onI18n(show)
  // 0.0.1 never saved the default model (ru-small), so an upgrading user has none chosen but may have it on the
  // phone: keep using it instead of sending them back to the first-run picker (and a 247 MB download).
  const settle = () => {
    if (!active && load('model') === null && installed.has(BUILTIN[0].id)) {
      active = BUILTIN[0]
      save('model', active.id)
      hooks.restart()
      hooks.refresh()
    }
    show()
  }
  Promise.all(allModels().map(async m => (await isInstalled(m.id)) && installed.add(m.id))).then(settle, settle)
}
