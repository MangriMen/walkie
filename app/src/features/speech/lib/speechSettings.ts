import { onI18n } from '@/shared/i18n'

import { type Note, createModelFiles } from '../api/modelFiles'
// Speech settings on the phone: the model sheet. Pick the model, download / cancel / delete models (modelFiles.ts), find
// more on Hugging Face, and the Whisper language. What is chosen, saved and when the recognizer restarts:
// speechChoice.ts.
import { allModels, findModel, addCustom, searchRepos, resolveRepo } from '../api/modelStore'
import { type SpeechChoice, createChooser } from '../api/speechChoice'
import type { SpeechActions, SpeechView } from '../model/speechView'

export { type SpeechChoice, loadSpeechChoice } from '../api/speechChoice'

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

/**
 * Finds out which models are already on the phone and keeps the model sheet (ui.speech) up to date; returns what the
 * sheet asks for (main.ts connects it as the speech intents).
 */
export function createSpeechSettings({ choice, restart, view }: SpeechSettingsDeps): SpeechActions {
  let note: Note = '' // the error line of the sheet
  const chooser = createChooser({
    choice,
    restart,
    show,
    chosen() {
      note = ''
      show()
    },
  })
  const files = createModelFiles({
    show,
    progress: (id, fraction) => view.progress(id, fraction),
    note: n => void (note = n),
    arrived: id => id === choice.model?.id && restart(), // clears "download the speech model" once it is loaded
    gone: id => chooser.forgetFiles(id),
  })

  function show() {
    view.show(
      allModels().map(m => ({ ...m, installed: files.has(m.id), progress: files.progress(m.id) })),
      choice.model?.id ?? null,
      typeof note === 'function' ? note() : note,
      choice.model?.kind === 'whisper' ? choice.whisperLang : null,
    )
  }

  /** First run: the model is chosen and fetched in one tap. */
  function pick(id: string) {
    const m = findModel(id)

    if (!m) {
      return
    }

    chooser.choose(m)

    if (!files.has(m.id)) {
      void files.download(m.id)
    }
  }

  async function add(repo: string) {
    const found = await resolveRepo(repo)
    addCustom(found.info) // no-op for a built-in or already added repo
    show()
  }

  function start() {
    chooser.settle(files.has)
    show()
  }

  onI18n(show)
  files.findInstalled().then(start, start)

  return {
    pick,
    select: chooser.select,
    setLang: chooser.setLang,
    search,
    add,
    remove: files.remove,
    cancel: files.cancel,
    download: files.download,
  }
}

/** Repos on Hugging Face for `q`, and whether each is in the list already. */
async function search(q: string) {
  const known = new Set(allModels().map(m => m.repo.toLowerCase()))

  return (await searchRepos(q)).map(repo => ({ repo, added: known.has(repo.toLowerCase()) }))
}
