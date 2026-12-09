// Runs sherpa-onnx (single-thread WASM, see tools/wasm in the repo root) off the UI thread.
// create: read the downloaded model files (modelStore) and build the recognizer. recognize: 16 kHz mono 16-bit PCM -> text.
import createSherpaModule from '@/platform/sherpa/asr.js'

import { getFile, NOT_DOWNLOADED, rolesOf, type Kind } from '../api/modelStore'
import { mountBlob } from './blobFile'

export type Request =
  | { kind: 'create'; model: { id: string; kind: Kind }; hint: string }
  | { kind: 'recognize'; id: number; pcm: Int16Array }
/** id 0 answers create. `ms` = time spent in the call. */
export type Reply = { id: number; text: string; ms: number } | { id: number; error: string }

// numbers match `asr_create` in tools/wasm/asr.c
const KIND: Record<Kind, number> = {
  transducer: 0,
  whisper: 1,
  'nemo-ctc': 2,
  'sense-voice': 3,
  paraformer: 4,
  'nemo-transducer': 5,
}
// Without leading silence the first word is often dropped.
const PAD = 4800 // 0.3 s at 16 kHz

let m: Awaited<ReturnType<typeof createSherpaModule>>
let handle = 0
let loading: Promise<void> | undefined

/** A model file as stored: a Blob (read from disk on demand), or bytes from an older install (ArrayBuffer or string). */
async function readFile(id: string, file: string): Promise<Blob | Uint8Array> {
  const data = await getFile(id, file)

  if (data === undefined) {
    throw new Error(NOT_DOWNLOADED)
  }

  if (data instanceof Blob) {
    return data
  }

  return typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
}

/** A Blob stays on disk (no second copy in JS memory while the recognizer is built); bytes are handed over as they are. */
function place(file: string, src: Blob | Uint8Array) {
  if (src instanceof Blob) {
    mountBlob(m.FS, file, src)
  } else {
    m.FS.writeFile('/' + file, src, { canOwn: true })
  }
}

async function load(model: { id: string; kind: Kind }, hint: string) {
  const roles = rolesOf(model.kind) // the model's files, tokens last
  // compiling the wasm and reading the model are independent: do both at once
  const [mod, files] = await Promise.all([
    createSherpaModule(),
    Promise.all(roles.map(f => readFile(model.id, f))),
  ])
  m = mod
  roles.forEach((f, i) => place(f, files[i]!))
  // asr_create(kind, a, b, c, tokens, lang): unused file slots stay NULL, Whisper language "" = detect it
  const paths = roles.map(f => m.stringToNewUTF8('/' + f))
  const tokens = paths.pop()!
  const lang = m.stringToNewUTF8(hint)

  handle = m._asr_create(
    KIND[model.kind],
    paths[0] ?? 0,
    paths[1] ?? 0,
    paths[2] ?? 0,
    tokens,
    lang,
  )

  ;[...paths, tokens, lang].forEach(p => m._free(p))

  for (const f of roles) {
    m.FS.unlink('/' + f)
  }

  if (!handle) {
    throw new Error('sherpa-onnx could not create the recognizer')
  }
}

/** 16 kHz mono PCM -> text, with PAD of silence on both sides. */
function recognize(pcm: Int16Array): string {
  if (!handle) {
    throw new Error('speech model is not loaded')
  }

  const n = pcm.length + 2 * PAD
  const p = m._malloc(n * 4)

  if (!p) {
    throw new Error('out of memory')
  }

  const f = m.HEAPF32
  const at = p / 4 + PAD
  f.fill(0, p / 4, at) // silence around the speech
  f.fill(0, at + pcm.length, p / 4 + n)

  for (let i = 0; i < pcm.length; i++) {
    f[at + i] = pcm[i] / 32768
  }

  const out = m._asr_recognize(handle, p, n)
  m._free(p)
  const text = m.UTF8ToString(out)
  m._free(out)

  return text
}

addEventListener('message', async (e: MessageEvent<Request>) => {
  const r = e.data
  const id = r.kind === 'create' ? 0 : r.id
  const t0 = performance.now()

  try {
    if (r.kind === 'create') {
      loading = load(r.model, r.hint)
      await loading
      postMessage({ id, text: '', ms: performance.now() - t0 } satisfies Reply)
    } else {
      await loading // a tap during loading must wait, not run on a half-built recognizer
      postMessage({ id, text: recognize(r.pcm), ms: performance.now() - t0 } satisfies Reply)
    }
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies Reply)
  }
})
