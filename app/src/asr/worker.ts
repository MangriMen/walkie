// Runs sherpa-onnx (single-thread WASM, see ../../../wasm) off the UI thread.
// create: fetch the model files and build the recognizer. recognize: 16 kHz mono float PCM -> text.
import createSherpaModule from './sherpa/asr.js'

export type Request = { kind: 'create'; base: string } | { kind: 'recognize'; id: number; pcm: Int16Array }
/** id 0 answers create. `ms` = time spent in the call. */
export type Reply = { id: number; text: string; ms: number } | { id: number; error: string }

const FILES = ['encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx', 'tokens.txt']
// Without leading silence the first word is often dropped.
const PAD = 4800 // 0.3 s at 16 kHz

let m: Awaited<ReturnType<typeof createSherpaModule>>
let handle = 0
let loading: Promise<void> | undefined

async function load(base: string) {
  // compiling the wasm and downloading the model are independent: do both at once
  const [mod, bufs] = await Promise.all([
    createSherpaModule(),
    Promise.all(
      FILES.map(async f => {
        const res = await fetch(base + f)
        // a dev server answers a missing file with index.html (200), which must not reach onnxruntime
        if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(`${f}: not found (HTTP ${res.status})`)
        return new Uint8Array(await res.arrayBuffer())
      }),
    ),
  ])
  m = mod
  FILES.forEach((f, i) => m.FS.writeFile('/' + f, bufs[i], { canOwn: true }))
  const args = FILES.map(f => m.stringToNewUTF8('/' + f))
  handle = m._asr_create(args[0], args[1], args[2], args[3])
  args.forEach(p => m._free(p))
  for (const f of FILES) m.FS.unlink('/' + f)
  if (!handle) throw new Error('sherpa-onnx could not create the recognizer')
}

addEventListener('message', async (e: MessageEvent<Request>) => {
  const r = e.data
  const id = r.kind === 'create' ? 0 : r.id
  const t0 = performance.now()
  try {
    if (r.kind === 'create') {
      loading = load(r.base)
      await loading
      postMessage({ id, text: '', ms: performance.now() - t0 } satisfies Reply)
    } else {
      await loading // a tap during loading must wait, not run on a half-built recognizer
      if (!handle) throw new Error('speech model is not loaded')
      const n = r.pcm.length + 2 * PAD
      const p = m._malloc(n * 4)
      if (!p) throw new Error('out of memory')
      const f = m.HEAPF32, at = p / 4 + PAD
      f.fill(0, p / 4, at) // silence around the speech
      f.fill(0, at + r.pcm.length, p / 4 + n)
      for (let i = 0; i < r.pcm.length; i++) f[at + i] = r.pcm[i] / 32768
      const out = m._asr_recognize(handle, p, n)
      m._free(p)
      const text = m.UTF8ToString(out)
      m._free(out)
      postMessage({ id, text, ms: performance.now() - t0 } satisfies Reply)
    }
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies Reply)
  }
})
