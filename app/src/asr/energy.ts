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
  if (!frames.length) return { speech: false, peak: 0, floor: 0 }
  const sorted = frames.slice().sort((a, b) => a - b)
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  const limit = Math.max(ABS_MIN, floor * REL)
  const loud = frames.filter(r => r > limit).length
  return { speech: loud >= MIN_FRAMES, peak: sorted[sorted.length - 1], floor }
}
