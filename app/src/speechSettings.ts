// Speech settings on the phone: pick the model, download / cancel / delete models, find more on Hugging Face,
// and the Whisper language. The choice is a per-device preference (page localStorage: the origin is stable
// in the QR/LAN modes).
import { BUILTIN, allModels, findModel, addCustom, isInstalled, downloadModel, removeModel, searchRepos, resolveRepo, type ModelInfo } from './asr/modelStore'
import { setSpeech, setSpeechHandler } from './ui'
import { errText } from './util'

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

let active: ModelInfo = findModel(load('model')) ?? BUILTIN[0]
// Whisper can be told the language ('' = detect it); short phrases are detected unreliably
let whisperLang = load('whisperLang') ?? ''

/** The chosen speech model and the Whisper language hint. Read at import, so recognition can start early. */
export const speech = {
  get model(): ModelInfo {
    return active
  },
  get whisperLang(): string {
    return whisperLang
  },
}

export interface SpeechHooks {
  /** The active model, its language or its files changed: start the recognizer again. */
  restart(): void
  /** Something the status line shows may have changed. */
  refresh(): void
  /** A model finished downloading: drop the "download the speech model" error. */
  downloaded(): void
}

const installed = new Set<string>()
const progress = new Map<string, number>() // 0..1 while downloading
const aborts = new Map<string, AbortController>()
let note = '' // error line in the sheet

function show() {
  setSpeech(
    allModels().map(m => ({ ...m, installed: installed.has(m.id), progress: progress.get(m.id) ?? null })),
    active.id,
    note,
    active.kind === 'whisper' ? whisperLang : null,
  )
}

/** Wires the settings sheet (ui.ts) and finds out which models are already on the phone. */
export function mountSpeechSettings(hooks: SpeechHooks) {
  setSpeechHandler({
    select(id) {
      active = findModel(id) ?? active
      save('model', active.id)
      note = ''
      show()
      hooks.restart()
      hooks.refresh()
    },
    setLang(lang) {
      whisperLang = lang
      save('whisperLang', lang)
      show()
      if (active.kind === 'whisper') hooks.restart()
    },
    async search(q) {
      const known = new Set(allModels().map(m => m.repo))
      return (await searchRepos(q)).map(repo => ({ repo, added: known.has(repo) }))
    },
    async add(repo) {
      const found = await resolveRepo(repo)
      addCustom(found.info)
      show()
    },
    async remove(id) {
      const m = findModel(id)
      if (!m) return
      try {
        await removeModel(m)
        installed.delete(id)
        note = ''
        if (id === active.id) hooks.restart() // reports "model not downloaded" until it is fetched again
      } catch (err) {
        note = `Delete failed: ${errText(err)}`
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
        await downloadModel(m, f => (progress.set(id, f), show()), ac.signal)
        installed.add(id)
        hooks.downloaded()
        if (m.id === active.id) hooks.restart()
      } catch (err) {
        if (!ac.signal.aborted) note = `Download failed: ${errText(err)}`
      }
      aborts.delete(id)
      progress.delete(id)
      show()
      hooks.refresh()
    },
  })
  Promise.all(allModels().map(async m => (await isInstalled(m.id)) && installed.add(m.id))).then(show, show)
}
