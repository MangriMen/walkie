// The speech models on the phone screen: what speechSettings.ts tells it (Ui.speech, a SpeechView) and what the
// model sheet asks the app for (Intents.speech). The models and the newer download fractions are signals made by
// mountUi(); the chip in the bar and the sheet read them.
import { createSignal } from 'solid-js'

import type { Speech, SpeechActions, SpeechView } from '../model/speechView'

export type { Speech, SpeechActions, SpeechRow, SpeechView } from '../model/speechView'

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
