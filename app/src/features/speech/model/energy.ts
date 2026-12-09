// Is there speech in a recording? Cheap energy check on the raw mic audio (PCM s16le, mono, 16 kHz), run before the
// recognizer: a silent recording (an accidental tap pair, a muted mic) is not worth decoding, and the models invent words
// ("Okay.") out of silence. Deliberately lenient: losing a real word is worse than decoding a silent clip.

const FRAME = 320 // samples = 20 ms
const MIN_FRAMES = 3 // 60 ms of voice is enough for "да"
/** RMS (of 32768) below which a frame is never speech: about -46 dBFS. Not tuned on a real G2 mic yet, see the log line. */
const ABS_MIN = 150
/** A frame is speech when it is this many times louder than the quiet part of the same recording (steady hiss, a fan). */
const REL = 2

export interface Energy {
  speech: boolean
  /** RMS of the loudest frame and of the quiet part (10th percentile), 0..32768: for the log. */
  peak: number
  floor: number
}

export function energy(pcm: Uint8Array): Energy {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength & ~1)
  const frames: number[] = []

  for (let at = 0; at + FRAME <= view.byteLength / 2; at += FRAME) {
    let sum = 0

    for (let i = at; i < at + FRAME; i++) {
      const v = view.getInt16(i * 2, true)
      sum += v * v
    }

    frames.push(Math.sqrt(sum / FRAME))
  }

  if (!frames.length) {
    return { speech: false, peak: 0, floor: 0 }
  }

  const sorted = frames.slice().sort((a, b) => a - b)
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  const limit = Math.max(ABS_MIN, floor * REL)
  const loud = frames.filter(r => r > limit).length

  return { speech: loud >= MIN_FRAMES, peak: sorted[sorted.length - 1], floor }
}

const PAUSE_FRAMES = 30 // 600 ms of quiet after speech: the speaker has finished a phrase
const MIN_CHUNK_FRAMES = 300 // 6 s: shorter recordings are decoded whole (the model hears the whole sentence)

/**
 * Finds a pause while the audio still arrives, so a long recording can be decoded phrase by phrase while the person keeps
 * talking (the offline models are slower than speech on a phone: GigaAM about 2x). feed() says "cut here" once the
 * current chunk is at least 6 s long and has a 600 ms pause after some speech; the caller cuts and calls cut().
 */
export class PauseDetector {
  private low = -1 // low byte of a sample whose high byte has not come yet
  private sum = 0
  private n = 0
  private floor = -1 // the quiet level: falls at once, rises slowly
  private heard = false
  private quiet = 0
  private frames = 0

  feed(pcm: Uint8Array): boolean {
    let ready = false

    for (let i = 0; i < pcm.length; i++) {
      if (this.low < 0) {
        this.low = pcm[i]
        continue
      }

      const v = (((pcm[i] << 8) | this.low) << 16) >> 16
      this.low = -1
      this.sum += v * v

      if (++this.n === FRAME) {
        ready = this.frame(Math.sqrt(this.sum / FRAME)) || ready
        this.sum = 0
        this.n = 0
      }
    }

    return ready
  }

  private frame(rms: number): boolean {
    this.floor = this.floor < 0 || rms < this.floor ? rms : this.floor + (rms - this.floor) * 0.002
    this.frames++

    if (rms > Math.max(ABS_MIN, this.floor * REL)) {
      this.heard = true
      this.quiet = 0
    } else {
      this.quiet++
    }

    return this.heard && this.quiet >= PAUSE_FRAMES && this.frames >= MIN_CHUNK_FRAMES
  }

  /** The chunk was cut: the next one starts empty (the quiet level is kept). */
  cut() {
    this.heard = false
    this.quiet = 0
    this.frames = 0
  }
}
