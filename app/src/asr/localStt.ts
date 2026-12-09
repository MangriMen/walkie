// On-phone speech recognition: same SttClient interface as stt.ts, but the audio never leaves the device.
// A sherpa-onnx model (see modelStore.ts) runs in a Web Worker; see worker.ts.
import { PauseDetector, energy } from './energy'
import type { SttClient } from './stt'
import type { Reply, Request } from './worker'
import type { ModelInfo } from './modelStore'

export interface LocalStt extends SttClient {
  /** Resolves when the model is loaded (rejects with the reason if not). */
  ready: Promise<void>
}

/** One growing buffer for the chunk being recorded: no allocation per BLE frame, converted to float in the worker. */
export function createPcmBuffer() {
  let buf = new Uint8Array(1 << 16)
  let len = 0

  return {
    append(c: Uint8Array) {
      if (len + c.length > buf.length) {
        const bigger = new Uint8Array(Math.max(buf.length * 2, len + c.length))
        bigger.set(buf.subarray(0, len))
        buf = bigger
      }

      buf.set(c, len)
      len += c.length
    },

    /** Whole 16-bit samples only, one copy (handed to the worker); a sample cut in half stays for the next chunk. */
    take(): Uint8Array {
      const odd = len & 1 ? buf[len - 1] : -1
      const pcm = buf.slice(0, len & ~1)
      len = 0

      if (buf.length > 1 << 20) {
        buf = new Uint8Array(1 << 16) // do not keep the buffer of one long recording
      }

      if (odd >= 0) {
        buf[len++] = odd // after the swap above: it must land in the buffer that is kept
      }

      return pcm
    },

    clear() {
      len = 0
    },
  }
}

/** `hint`: language code for Whisper ('' = let it detect the language). */
// oxlint-disable-next-line eslint/max-lines-per-function -- a factory: its state and short inner functions live in one closure
export function startLocalStt(
  model: Pick<ModelInfo, 'id' | 'kind'>,
  hint: string,
  onText: (text: string) => void,
  onError?: (err: unknown) => void,
): LocalStt {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const send = (r: Request, transfer: Transferable[] = []) => worker.postMessage(r, transfer)
  const buf = createPcmBuffer()
  let nextId = 1
  let ignoreUpTo = 0 // replies to requests up to this id were cancelled
  // A long recording is cut at pauses and decoded phrase by phrase while the person talks; the texts are joined when the
  // last one is in. Short recordings are one chunk, as before.
  interface Utterance {
    parts: (string | null)[] // null = still being decoded
    ended: boolean
  }
  let utt: Utterance = { parts: [], ended: false }
  let pause = new PauseDetector()
  const owner = new Map<number, { utt: Utterance; at: number }>()
  let resolveReady!: () => void
  let rejectReady!: (e: Error) => void
  const ready = new Promise<void>((res, rej) => ((resolveReady = res), (rejectReady = rej)))

  function finish(u: Utterance) {
    if (!u.ended || u.parts.includes(null)) {
      return
    }

    onText(u.parts.filter(Boolean).join(' '))
  }

  /** Sends what is in the buffer as one chunk of the utterance (a pause was found, or the recording ended). */
  function flush() {
    const pcm = buf.take()
    const e = energy(pcm)

    console.log(
      `local STT: ${(pcm.length / 32000).toFixed(1)} s, loudest ${Math.round(e.peak)}, quiet ${Math.round(e.floor)} (of 32768) -> ${e.speech ? 'speech' : 'silence'}`,
    )

    if (!e.speech) {
      return void utt.parts.push('') // silence: nothing to decode
    }

    const id = nextId++
    owner.set(id, { utt, at: utt.parts.push(null) - 1 })
    send({ kind: 'recognize', id, pcm: new Int16Array(pcm.buffer) }, [pcm.buffer])
  }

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

      return
    }

    const o = owner.get(r.id)
    owner.delete(r.id)

    if (!o || r.id <= ignoreUpTo) {
      return // cancelled: dropped
    }

    if ('error' in r) {
      onError?.(new Error(r.error))
    } else {
      console.log(`local STT: ${Math.round(r.ms)} ms -> ${r.text}`)
      o.utt.parts[o.at] = r.text
      finish(o.utt)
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
      buf.clear()
      utt = { parts: [], ended: false }
      pause = new PauseDetector()
    },
    sendPcm(c) {
      buf.append(c)

      if (pause.feed(c)) {
        pause.cut()
        flush()
      }
    },
    end() {
      flush()
      utt.ended = true
      finish(utt)
    },
    cancel() {
      buf.clear()
      ignoreUpTo = nextId - 1
    },
    close() {
      worker.terminate()
    },
  }
}
