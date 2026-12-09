// On-phone speech recognition: same SttClient interface as stt.ts, but the audio never leaves the device.
// A sherpa-onnx model (see modelStore.ts) runs in a Web Worker; see worker.ts. A recording is cut into chunks at pauses
// (energy.ts); which answer belongs where, and when the text is whole: transcript.ts.
import { PauseDetector, energy } from '../model/energy'
import type { SttClient } from '../model/stt'
import type { Reply, Request } from './worker'
import type { ModelInfo } from '../api/modelStore'
import { createTranscript } from '../model/transcript'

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
export function startLocalStt(
  model: Pick<ModelInfo, 'id' | 'kind'>,
  hint: string,
  onText: (text: string) => void,
  onError?: (err: unknown) => void,
): LocalStt {
  const worker = startWorker({ id: model.id, kind: model.kind }, hint, answered, onError)
  const buf = createPcmBuffer()
  const transcript = createTranscript(onText)
  let pause = new PauseDetector()

  /** Sends what is in the buffer as one chunk of the recording (a pause was found, or the recording ended). */
  function flush() {
    const pcm = buf.take()
    const e = energy(pcm)

    console.log(
      `local STT: ${(pcm.length / 32000).toFixed(1)} s, loudest ${Math.round(e.peak)}, quiet ${Math.round(e.floor)} (of 32768) -> ${e.speech ? 'speech' : 'silence'}`,
    )

    if (!e.speech) {
      return transcript.silence() // nothing to decode
    }

    worker.recognize(transcript.chunk(), pcm)
  }

  function answered(r: Reply) {
    const fill = transcript.take(r.id)

    if (!fill) {
      return // cancelled: dropped
    }

    if ('error' in r) {
      return onError?.(new Error(r.error))
    }

    console.log(`local STT: ${Math.round(r.ms)} ms -> ${r.text}`)
    fill(r.text)
  }

  return {
    ready: worker.ready,
    begin() {
      buf.clear()
      transcript.begin()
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
      transcript.end()
    },
    cancel() {
      buf.clear()
      transcript.cancel()
    },
    close() {
      worker.close()
    },
  }
}

/**
 * The recognizer in its Web Worker: the model starts loading at once (`ready` says how it went); recognize() sends a
 * chunk (its buffer is handed over), and every answer to one goes to `answered`. A crashed worker rejects `ready` and
 * goes to `onError`.
 */
function startWorker(
  model: { id: string; kind: ModelInfo['kind'] },
  hint: string,
  answered: (r: Reply) => void,
  onError?: (err: unknown) => void,
) {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const send = (r: Request, transfer: Transferable[] = []) => worker.postMessage(r, transfer)
  let resolveReady!: () => void
  let rejectReady!: (e: Error) => void
  const ready = new Promise<void>((res, rej) => ((resolveReady = res), (rejectReady = rej)))

  worker.onmessage = (e: MessageEvent<Reply>) => {
    const r = e.data

    if (r.id !== 0) {
      return answered(r)
    }

    // loading the model: reported through `ready` only
    if ('error' in r) {
      return rejectReady(new Error(r.error))
    }

    console.log(`local STT model ready in ${Math.round(r.ms)} ms`)
    resolveReady()
  }

  worker.onerror = e => {
    const err = new Error(e.message || 'STT worker failed')
    rejectReady(err)
    onError?.(err)
  }

  send({ kind: 'create', model, hint })

  return {
    ready,
    recognize(id: number, pcm: Uint8Array) {
      send({ kind: 'recognize', id, pcm: new Int16Array(pcm.buffer) }, [pcm.buffer])
    },
    close: () => worker.terminate(),
  }
}
