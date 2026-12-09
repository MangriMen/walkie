// The speech models on the phone screen: what app/speechSettings.ts tells it (Ui.speech, a SpeechView) and what the
// model sheet asks the app for (Intents.speech). The models and the newer download fractions are signals made by
// mountUi(); the chip in the bar and the sheet read them.
import { createSignal } from 'solid-js'

export interface SpeechRow {
  id: string
  lang: string
  title: string
  note: string
  bytes: number
  installed: boolean
  /** 0..1 while downloading, else null. */
  progress: number | null
}

/** The speech models as the sheet shows them. */
export interface Speech {
  rows: SpeechRow[]
  /** The chosen model, null = none yet (first run). */
  activeId: string | null
  /** An error under the list ('' = none). */
  note: string
  /** The Whisper language ('' = detect it); null hides the switch (it applies to Whisper models only). */
  whisperLang: string | null
}

/** What the speech sheet asks the app for. */
export interface SpeechActions {
  select(id: string): void
  /** First run: use this model and fetch it. */
  pick(id: string): void
  download(id: string): void
  remove(id: string): void
  cancel(id: string): void
  setLang(lang: string): void
  search(q: string): Promise<{ repo: string; added: boolean }[]>
  add(repo: string): Promise<void>
}

/** What the app tells the screen about the models (Ui.speech). */
export interface SpeechView {
  /** One row per model; tapping an installed row picks it, the others offer Download. */
  show(rows: SpeechRow[], activeId: string | null, note: string, whisperLang: string | null): void
  /** A download moved on: only that row's bar and text change, the list is not rebuilt per chunk. */
  progress(id: string, fraction: number): void
}

/** Until the app's actions are connected a tap does nothing and a search finds nothing. */
export const NO_SPEECH: SpeechActions = {
  select() {},
  pick() {},
  download() {},
  remove() {},
  cancel() {},
  setLang() {},
  search: async () => [],
  add: async () => {},
}

/** The models as told (null = not told yet), the download fractions newer than the rows (by model id), and the view. */
export function createSpeechModels() {
  const [models, putModels] = createSignal<Speech | null>(null)
  const [live, putLive] = createSignal<Readonly<Record<string, number>>>({})

  const view: SpeechView = {
    show(rows, activeId, note, whisperLang) {
      putModels({ rows, activeId, note, whisperLang })
      putLive({}) // the rows carry the progress as it is now
    },
    progress: (id, fraction) => putLive(p => ({ ...p, [id]: fraction })),
  }

  return { models, live, view }
}

export type SpeechModels = ReturnType<typeof createSpeechModels>
