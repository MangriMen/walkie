// The recognizer the push-to-talk logic talks to (implemented by localStt.ts: sherpa-onnx in a Web Worker).
//
// Mic format from the G2: PCM s16le @ 16 kHz, mono.
export interface SttClient {
  /** Start a new utterance, numbered `utt` by the caller: its transcript arrives with that number. */
  begin(utt: number): void
  /** Audio of the utterance; ignored outside one (after end() or cancel(), before the next begin()). */
  sendPcm(chunk: Uint8Array): void
  /** Finish the utterance; the transcript arrives via onText. */
  end(): void
  /** Abandon the utterance: its result, if one still arrives, is dropped. */
  cancel(): void
  close(): void
}
