// The speech models as the phone screen shows them: what the app tells the screen (SpeechView) and what the model
// sheet asks the app for (SpeechActions). The screen makes the view, speechSettings.ts drives it.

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
