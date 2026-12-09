import type { ModelInfo } from '../api/modelStore'
// On-phone speech recognition: same SttClient interface as stt.ts, but the audio never leaves the device.
// A sherpa-onnx model (see modelStore.ts) runs in a Web Worker; see worker.ts. A recording is cut into chunks at pauses
// (energy.ts); which answer belongs where, and when the text is whole: transcript.ts.
import { PauseDetector, energy } from '../model/energy'
import type { SttClient } from '../model/stt'
import { type Transcript, createTranscript } from '../model/transcript'
import type { Reply, Request } from './worker'

export interface LocalStt extends SttClient {
  /** Resolves when the model is loaded (rejects with the reason if not). */
  ready: Promise<void>
}

/** A recognition error; `crashed`: the worker itself died (nothing more will be recognized by this client). */
export type SttErrorHandler = (err: unknown, crashed: boolean) => void

const BYTES_PER_SEC = 32000 // 16 kHz x 2 bytes (mono s16le)
const START_BYTES = 1 << 16 // the chunk buffer to begin with: 2 s of audio
const KEEP_MAX_BYTES = 1 << 20 // a buffer grown past this (33 s) by one long recording is not kept

/** One growing buffer for the chunk being recorded: no allocation per BLE frame, converted to float in the worker. */
export function createPcmBuffer() {
  let buf = new Uint8Array(START_BYTES)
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

      if (buf.length > KEEP_MAX_BYTES) {
        buf = new Uint8Array(START_BYTES) // do not keep the buffer of one long recording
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

/** Where the worker's answers go: each into its chunk's place in the transcript; an error to `onError`. */
function answerTo(transcript: Transcript, onError?: SttErrorHandler) {
  return (r: Reply) => {
    const fill = transcript.take(r.id)

    if (!fill) {
      return // cancelled: dropped
    }

    if ('error' in r) {
      return onError?.(new Error(r.error), false)
    }

    console.log(`local STT: ${Math.round(r.ms)} ms, ${r.text.length} chars`) // not the text: it is the user's speech
    fill(r.text)
  }
}

/** `hint`: language code for Whisper ('' = let it detect the language). */
export function startLocalStt(
  model: Pick<ModelInfo, 'id' | 'kind'>,
  hint: string,
  onText: (text: string, utt: number) => void,
  onError?: SttErrorHandler,
): LocalStt {
  const transcript = createTranscript(onText)
  const answered = answerTo(transcript, onError)
  const worker = startWorker({ id: model.id, kind: model.kind }, hint, answered, onError)
  const buf = createPcmBuffer()
  let pause = new PauseDetector()
  // Between begin() and end() / cancel(): frames still in flight after that belong to no utterance and are dropped
  let recording = false

  /** Sends what is in the buffer as one chunk of the recording (a pause was found, or the recording ended). */
  function flush() {
    const pcm = buf.take()
    const e = energy(pcm)

    console.log(
      `local STT: ${(pcm.length / BYTES_PER_SEC).toFixed(1)} s, loudest ${Math.round(e.peak)}, quiet ${Math.round(e.floor)} (of 32768) -> ${e.speech ? 'speech' : 'silence'}`,
    )

    if (!e.speech) {
      return transcript.silence() // nothing to decode
    }

    worker.recognize(transcript.chunk(), pcm)
  }

  return {
    ready: worker.ready,
    begin(utt) {
      buf.clear()
      transcript.begin(utt)
      pause = new PauseDetector()
      recording = true
    },
    sendPcm(c) {
      if (!recording) {
        return
      }

      buf.append(c)

      if (pause.feed(c)) {
        pause.cut()
        flush()
      }
    },
    end() {
      if (!recording) {
        return
      }

      recording = false
      flush()
      transcript.end()
    },
    cancel() {
      recording = false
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
 * goes to `onError` as crashed.
 */
function startWorker(
  model: { id: string; kind: ModelInfo['kind'] },
  hint: string,
  answered: (r: Reply) => void,
  onError?: SttErrorHandler,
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
    onError?.(err, true)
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
