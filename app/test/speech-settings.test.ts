// The speech settings as a factory: the choice is read from the phone's storage, changed by the sheet, and every change
// of the model in use asks for a restart. The sheet (the view handed in) and the model files (modelStore) are fakes.
// Run: bun run test from the repo root.
import { beforeEach, expect, test, vi } from 'vitest'

const mem = new Map<string, string>()

Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  },
})

let handler!: import('../src/features/speech/model/speechView').SpeechActions // what the sheet asks for: the last rig's
const shown: (string | null)[] = [] // the active model id of every redraw of the sheet

/** The sheet as main.ts hands it in (ui.speech). */
const view: import('../src/features/speech/model/speechView').SpeechView = {
  show: (_rows, active) => void shown.push(active),
  progress() {},
}

const RU = { id: 'ru', kind: 'transducer', lang: 'ru', repo: 'x/ru' }
const WHISPER = { id: 'wh', kind: 'whisper', lang: 'multi', repo: 'x/wh' }
const CUSTOM = { id: 'custom', kind: 'transducer', lang: 'de', repo: 'y/de' }
const ALL = [RU, WHISPER, CUSTOM]
const onPhone = new Set<string>()

vi.doMock('../src/features/speech/api/modelStore', () => ({
  BUILTIN: [RU, WHISPER],
  allModels: () => ALL,
  findModel: (id: string | null) => ALL.find(m => m.id === id),
  addCustom() {},
  isInstalled: async (id: string) => onPhone.has(id),
  downloadModel: async () => {},
  removeModel: async () => {},
  searchRepos: async () => [],
  resolveRepo: async () => ({ info: CUSTOM }),
}))

const { createSpeechSettings, loadSpeechChoice } =
  await import('../src/features/speech/lib/speechSettings')

const flush = () => new Promise(r => setTimeout(r, 0))

/** The settings as main.ts builds them: the choice read first, the sheet wired later. */
function rig() {
  const choice = loadSpeechChoice()
  let restarts = 0
  handler = createSpeechSettings({ choice, restart: () => void restarts++, view })

  return { choice, restarts: () => restarts }
}

beforeEach(() => {
  mem.clear()
  onPhone.clear()
  shown.length = 0
})

test('the choice is read from the phone storage when asked, not at import', () => {
  expect(loadSpeechChoice()).toEqual({ model: null, whisperLang: '' })
  mem.set('model', 'ru')
  mem.set('whisperLang', 'de')
  expect(loadSpeechChoice()).toEqual({ model: RU, whisperLang: 'de' })
})

test('selecting another model changes the choice, saves it and restarts; the one in use does nothing', async () => {
  onPhone.add('ru').add('wh')
  mem.set('model', 'ru')
  const { choice, restarts } = rig()
  await flush()
  handler.select('ru')
  expect(restarts()).toBe(0)
  handler.select('wh')
  expect(choice.model).toBe(WHISPER)
  expect(mem.get('model')).toBe('wh')
  expect(restarts()).toBe(1)
  expect(shown.at(-1)).toBe('wh')
})

test('the Whisper language restarts only a Whisper model', async () => {
  mem.set('model', 'ru')
  const a = rig()
  await flush()
  handler.setLang('de')
  expect(a.choice.whisperLang).toBe('de')
  expect(mem.get('whisperLang')).toBe('de')
  expect(a.restarts()).toBe(0)

  mem.set('model', 'wh')
  const b = rig()
  await flush()
  handler.setLang('en')
  expect(b.restarts()).toBe(1)
})

test('deleting the files of an added model in use: nothing is chosen any more, and the recognizer restarts', async () => {
  onPhone.add('custom')
  mem.set('model', 'custom')
  const { choice, restarts } = rig()
  await flush()
  await handler.remove('custom')
  expect(choice.model).toBeNull()
  expect(mem.get('model')).toBe('')
  expect(restarts()).toBe(1)
})

test('an upgrade from 0.0.1 (nothing saved, the default model on the phone) keeps using it', async () => {
  onPhone.add('ru')
  const { choice, restarts } = rig()
  expect(choice.model).toBeNull()
  await flush()
  expect(choice.model).toBe(RU)
  expect(mem.get('model')).toBe('ru')
  expect(restarts()).toBe(1)
})
