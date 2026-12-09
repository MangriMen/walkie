// The text of one recording, chunk by chunk. A long recording is cut at pauses and decoded phrase by phrase while the
// person talks (localStt.ts); the answers come back by request id, in any order, and the texts are joined when the
// recording has ended and the last one is in. Short recordings are one chunk.

/** One recording. */
interface Utterance {
  /** The recording's number, given by begin(): its text is told with it. */
  utt: number
  parts: (string | null)[] // null = still being decoded
  ended: boolean
}

export interface Transcript {
  /**
   * A new recording, numbered `utt` by the caller: what comes next belongs to it, and its text is told with that number.
   * Answers to the earlier ones still go to theirs.
   */
  begin(utt: number): void
  /** A chunk goes to be decoded: its request id, its place is kept in the recording. */
  chunk(): number
  /** A chunk of silence: nothing to decode, an empty place. */
  silence(): void
  /** The recording ended: its text is told once every chunk is in (at once, if they are). */
  end(): void
  /** The answer to request `id` goes here: `fill(text)`. null = cancelled (or unknown): the answer is dropped. */
  take(id: number): ((text: string) => void) | null
  /** Every request made so far is dropped. */
  cancel(): void
}

export function createTranscript(onText: (text: string, utt: number) => void): Transcript {
  let nextId = 1
  let ignoreUpTo = 0 // answers to requests up to this id were cancelled
  let utt: Utterance = { utt: 0, parts: [], ended: false }
  const owner = new Map<number, { utt: Utterance; at: number }>()

  function finish(u: Utterance) {
    if (!u.ended || u.parts.includes(null)) {
      return
    }

    onText(u.parts.filter(Boolean).join(' '), u.utt)
  }

  return {
    begin(n) {
      utt = { utt: n, parts: [], ended: false }
    },

    chunk() {
      const id = nextId++
      owner.set(id, { utt, at: utt.parts.push(null) - 1 })

      return id
    },

    silence() {
      utt.parts.push('')
    },

    end() {
      utt.ended = true
      finish(utt)
    },

    take(id) {
      const o = owner.get(id)
      owner.delete(id)

      if (!o || id <= ignoreUpTo) {
        return null
      }

      return text => {
        o.utt.parts[o.at] = text
        finish(o.utt)
      }
    },

    cancel() {
      ignoreUpTo = nextId - 1
    },
  }
}
