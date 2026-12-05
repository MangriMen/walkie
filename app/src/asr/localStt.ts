// On-phone speech recognition: same SttClient interface as stt.ts, but the audio never leaves the device.
// sherpa-onnx zipformer small-ru (vosk) runs in a Web Worker; see worker.ts.
import type { SttClient } from './stt'
import type { Reply, Request } from './worker'

export interface LocalStt extends SttClient {
  /** Resolves when the model is loaded (rejects with the reason if not). */
  ready: Promise<void>
}

export function startLocalStt(onText: (text: string) => void, onError?: (err: unknown) => void): LocalStt {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const send = (r: Request, transfer: Transferable[] = []) => worker.postMessage(r, transfer)
  // One growing buffer for the utterance: no allocation per BLE frame, converted to float in the worker.
  let buf = new Uint8Array(1 << 16)
  let len = 0
  let nextId = 1
  let resolveReady!: () => void
  let rejectReady!: (e: Error) => void
  const ready = new Promise<void>((res, rej) => ((resolveReady = res), (rejectReady = rej)))

  worker.onmessage = (e: MessageEvent<Reply>) => {
    const r = e.data
    if (r.id === 0) {
      // loading the model: reported through `ready` only
      if ('error' in r) rejectReady(new Error(r.error))
      else (console.log(`local STT model ready in ${Math.round(r.ms)} ms`), resolveReady())
    } else if ('error' in r) onError?.(new Error(r.error))
    else (console.log(`local STT: ${Math.round(r.ms)} ms -> ${r.text}`), onText(r.text))
  }
  worker.onerror = e => {
    const err = new Error(e.message || 'STT worker failed')
    rejectReady(err)
    onError?.(err)
  }
  // the worker resolves URLs against its own script, so hand it an absolute one
  send({ kind: 'create', base: new URL(import.meta.env.BASE_URL + 'models/ru-small/', document.baseURI).href })

  return {
    ready,
    begin() {
      len = 0
    },
    sendPcm(c) {
      if (len + c.length > buf.length) {
        const bigger = new Uint8Array(Math.max(buf.length * 2, len + c.length))
        bigger.set(buf.subarray(0, len))
        buf = bigger
      }
      buf.set(c, len)
      len += c.length
    },
    end() {
      const pcm = buf.slice(0, len & ~1) // whole 16-bit samples only; one copy, handed to the worker
      len = 0
      send({ kind: 'recognize', id: nextId++, pcm: new Int16Array(pcm.buffer) }, [pcm.buffer])
    },
    cancel() {
      len = 0
    },
    close() {
      worker.terminate()
    },
  }
}
