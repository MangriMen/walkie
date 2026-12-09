// Downloading a model (speech/api/modelStore.ts downloadModel): what is fetched, stored and reported, with a fake
// Hugging Face (fetch) and a fake IndexedDB (modelBlobs). Run: bun run test from the repo root.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

type Blobs = typeof import('../src/features/speech/api/modelBlobs')
type ModelInfo = import('../src/features/speech/api/modelStore').ModelInfo

const files = new Map<string, unknown>()

vi.doMock('../src/features/speech/api/modelBlobs', async () => {
  const real = await vi.importActual<Blobs>('../src/features/speech/api/modelBlobs')

  return {
    DONE: real.DONE,
    readToBlob: real.readToBlob,
    getFile: async (id: string, f: string) => files.get(`${id}/${f}`),
    putFile: async (id: string, f: string, data: unknown) => void files.set(`${id}/${f}`, data),
    deleteFile: async (id: string, f: string) => void files.delete(`${id}/${f}`),
  }
})

const { downloadModel } = await import('../src/features/speech/api/modelStore')
const { DONE } = await import('../src/features/speech/api/modelBlobs')

/** The files the repo lists now; every URL fetched. */
let siblings: { rfilename: string; size?: number }[] = []
const fetched: string[] = []

beforeEach(() => {
  files.clear()
  fetched.length = 0

  vi.stubGlobal('fetch', async (url: unknown) => {
    const u = String(url)
    fetched.push(u)

    // the repo's file list, or any file: 10 bytes (a page served for "undefined" would be one too)
    return u.includes('/api/models/')
      ? new Response(JSON.stringify({ siblings }))
      : new Response(new Uint8Array(10))
  })
})

afterEach(() => vi.unstubAllGlobals())

const MODEL: ModelInfo = {
  id: 'x',
  lang: 'ru',
  title: 'x',
  note: '',
  bytes: 40,
  kind: 'transducer',
  repo: 'me/sherpa-onnx-x',
}
const TRANSDUCER = ['encoder.onnx', 'decoder.onnx', 'joiner.onnx', 'tokens.txt'].map(rfilename => ({
  rfilename,
  size: 10,
}))
const modelFetches = () => fetched.filter(u => !u.includes('/api/models/'))

test('the files of every role are fetched and stored, the marker last; the fraction is reported', async () => {
  siblings = TRANSDUCER
  const seen: number[] = []
  await downloadModel(MODEL, f => seen.push(f))
  expect(modelFetches()).toHaveLength(4)
  expect([...files.keys()]).toEqual(['x/encoder', 'x/decoder', 'x/joiner', 'x/tokens', `x/${DONE}`])
  expect(seen).toEqual([0.25, 0.5, 0.75, 1])
})

// Was a bug: the stored kind was trusted; a role the re-read repo has no file for was fetched as `undefined` (in the
// WebView: a page of the app's own server) and stored as a model file.
test('a role the repo no longer has a file for: a clear error before anything is fetched, nothing stored', async () => {
  siblings = TRANSDUCER.filter(s => !s.rfilename.startsWith('joiner')) // reads as a Whisper repo now
  await expect(downloadModel(MODEL, () => {})).rejects.toThrow(/joiner/)
  expect(modelFetches()).toEqual([])
  expect([...files.keys()]).toEqual([])
})

// Was a bug: with an unknown size (0) the bar jumped to 100 % at the first bytes.
test('a model of unknown size reports no fraction', async () => {
  siblings = TRANSDUCER.map(s => ({ rfilename: s.rfilename }))
  const seen: number[] = []
  await downloadModel({ ...MODEL, bytes: 0 }, f => seen.push(f))
  expect(seen).toEqual([])
  expect(files.has(`x/${DONE}`)).toBe(true)
})
