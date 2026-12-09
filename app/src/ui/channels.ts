// What app/ pushes into the screen besides the store: the feed (app/messages.ts) and the speech models with the
// actions of their sheet (app/speechSettings.ts). Those modules import these functions directly, so the signals live
// here, at module level, and the screen reads them.
import { createSignal } from 'solid-js'

// --- types ---

export interface FeedMsg {
  uid: number
  name: string
  text: string
  /** Unix seconds. */
  ts: number
}

export interface Feed {
  msgs: readonly FeedMsg[]
  /** Our own user id: our messages are drawn as ours. */
  myUid: number
}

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
export interface SpeechHandler {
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

// --- state ---

const NO_HANDLER: SpeechHandler = {
  select() {},
  pick() {},
  download() {},
  remove() {},
  cancel() {},
  setLang() {},
  search: async () => [],
  add: async () => {},
}

const [feed, putFeed] = createSignal<Feed>({ msgs: [], myUid: -1 })
const [speech, putSpeech] = createSignal<Speech | null>(null) // null = not told yet
const [progress, putProgress] = createSignal<Readonly<Record<string, number>>>({}) // newer than the rows, by model id
let handler = NO_HANDLER

// --- what the screen reads ---

export { feed, progress, speech }

export const speechHandler = () => handler

// --- what app/ calls ---

/** The messages of the room, oldest first. The list may be the app's own array: it is copied. */
export function setFeed(msgs: readonly FeedMsg[], myUid: number) {
  putFeed({ msgs: [...msgs], myUid })
}

/** One row per model; tapping an installed row picks it, the others offer Download. */
export function setSpeech(rows: SpeechRow[], activeId: string | null, note: string, whisperLang: string | null) {
  putSpeech({ rows, activeId, note, whisperLang })
  putProgress({}) // the rows carry the progress as it is now
}

/** A download moved on: only that row's bar and text change, the list is not rebuilt per chunk. */
export function setProgress(id: string, fraction: number) {
  putProgress(p => ({ ...p, [id]: fraction }))
}

export function setSpeechHandler(h: SpeechHandler) {
  handler = h
}
