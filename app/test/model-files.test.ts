// The speech models' files (speech/api/modelFiles.ts): a download with its progress, cancel, a failure, delete. The model
// store is a fake. Run: bun run test from the repo root.
import { expect, test, vi } from 'vitest'

const RU = { id: 'ru', kind: 'transducer', lang: 'ru', repo: 'x/ru' }
let fetching: {
  chunk(f: number): void
  done(): void
  fail(e: Error): void
  signal: AbortSignal
} | null = null
let removeFails = false

vi.doMock('../src/features/speech/api/modelStore', () => ({
  allModels: () => [RU],
  findModel: (id: string) => (id === RU.id ? RU : undefined),
  isInstalled: async () => false,
  removeModel: async () => {
    if (removeFails) {
      throw new Error('disk')
    }
  },
  downloadModel: (_m: unknown, chunk: (f: number) => void, signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
      fetching = { chunk, done, fail, signal }
      signal.addEventListener('abort', () => fail(new Error('aborted')))
    }),
}))

Object.defineProperty(globalThis, 'navigator', { value: { language: 'en' }, configurable: true })
const { createModelFiles } = await import('../src/features/speech/api/modelFiles')

const flush = () => new Promise(r => setTimeout(r, 0))

function setup() {
  const log: string[] = []
  const notes: string[] = []
  const files = createModelFiles({
    show: () => void log.push('show'),
    progress: (id, f) => void log.push(`progress ${id} ${f}`),
    note: n => void notes.push(typeof n === 'function' ? n() : n),
    arrived: id => void log.push(`arrived ${id}`),
    gone: id => void log.push(`gone ${id}`),
  })

  return { files, log, notes }
}

test('a download shows its progress, a second tap meanwhile does nothing; the files arrive', async () => {
  const { files, log } = setup()
  const done = files.download('ru')
  void files.download('ru')
  fetching!.chunk(0.5)
  expect(files.progress('ru')).toBe(0.5)
  fetching!.done()
  await done
  expect(files.has('ru')).toBe(true)
  expect(files.progress('ru')).toBeNull()
  expect(log).toEqual(['show', 'progress ru 0.5', 'arrived ru', 'show'])
})

test('a cancelled download says nothing; a failed one says why', async () => {
  const { files, notes } = setup()
  const cancelled = files.download('ru')
  files.cancel('ru')
  await cancelled
  expect(notes).toEqual([''])
  expect(files.has('ru')).toBe(false)

  const failed = files.download('ru')
  fetching!.fail(new Error('network down'))
  await failed
  expect(notes.at(-1)).toContain('network down')
})

test('delete: the files are gone (or the reason it failed is shown)', async () => {
  const { files, log, notes } = setup()
  const d = files.download('ru')
  fetching!.done()
  await d
  removeFails = true
  await files.remove('ru')
  expect(files.has('ru')).toBe(true)
  expect(notes.at(-1)).toContain('disk')
  removeFails = false
  await files.remove('ru')
  await flush()
  expect(files.has('ru')).toBe(false)
  expect(log.at(-2)).toBe('gone ru')
})
