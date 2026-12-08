// On-phone speech recognition: same SttClient interface as stt.ts, but the audio never leaves the device.
// A sherpa-onnx model (see modelStore.ts) runs in a Web Worker; see worker.ts.
import { energy } from './energy'
import type { SttClient } from './stt'
import type { Reply, Request } from './worker'
import type { ModelInfo } from './modelStore'

export interface LocalStt extends SttClient {
  /** Resolves when the model is loaded (rejects with the reason if not). */
  ready: Promise<void>
}

/** `hint`: language code for Whisper ('' = let it detect the language). */
export function startLocalStt(
  model: Pick<ModelInfo, 'id' | 'kind'>,
  hint: string,
  onText: (text: string) => void,
  onError?: (err: unknown) => void,
): LocalStt {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const send = (r: Request, transfer: Transferable[] = []) => worker.postMessage(r, transfer)
  // One growing buffer for the utterance: no allocation per BLE frame, converted to float in the worker.
  let buf = new Uint8Array(1 << 16)
  let len = 0
  let nextId = 1
  let ignoreUpTo = 0 // replies to requests up to this id were cancelled
  let resolveReady!: () => void
  let rejectReady!: (e: Error) => void
  const ready = new Promise<void>((res, rej) => ((resolveReady = res), (rejectReady = rej)))

  worker.onmessage = (e: MessageEvent<Reply>) => {
    const r = e.data
    if (r.id === 0) {
      // loading the model: reported through `ready` only
      if ('error' in r) {
        rejectReady(new Error(r.error))
      } else {
        console.log(`local STT model ready in ${Math.round(r.ms)} ms`)
        resolveReady()
      }
    } else if (r.id <= ignoreUpTo) {
      // cancelled: dropped
    } else if ('error' in r) {
      onError?.(new Error(r.error))
    } else {
      console.log(`local STT: ${Math.round(r.ms)} ms -> ${r.text}`)
      onText(r.text)
    }
  }
  worker.onerror = e => {
    const err = new Error(e.message || 'STT worker failed')
    rejectReady(err)
    onError?.(err)
  }
  send({ kind: 'create', model: { id: model.id, kind: model.kind }, hint })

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
      if (buf.length > 1 << 20) buf = new Uint8Array(1 << 16) // do not keep the buffer of one long recording
      const e = energy(pcm)
      console.log(
        `local STT: ${(pcm.length / 32000).toFixed(1)} s, loudest ${Math.round(e.peak)}, quiet ${Math.round(e.floor)} (of 32768) -> ${e.speech ? 'speech' : 'silence'}`,
      )
      if (!e.speech) return onText('') // silence: "nothing heard" at once, no decoding
      send({ kind: 'recognize', id: nextId++, pcm: new Int16Array(pcm.buffer) }, [pcm.buffer])
    },
    cancel() {
      len = 0
      ignoreUpTo = nextId - 1
    },
    close() {
      worker.terminate()
    },
  }
}
