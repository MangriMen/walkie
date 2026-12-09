// What goes out to the relay: a text cut into messages that fit the wire, and the says the relay has not echoed yet.
import type { RoomKeys } from './crypto'

export const MAX_TEXT = 500 // characters (code points) of one message
export const MAX_NAME = 32
// What one message may cost once JSON-escaped and UTF-8 encoded (a control character is 6 bytes, an emoji 4). With the
// sender's name and the fixed fields, the relay's limit on the encrypted payload (maxCipher, 3200 base64 characters)
// holds for any text: wire-limits.test.ts.
export const MAX_TEXT_BYTES = 2000

// A say not echoed for a minute is dropped, not resent.
const RESEND_WINDOW_MS = 60000

const encoder = new TextEncoder()

/** Who says: the room keys, our uid and name. */
interface Sender {
  keys: RoomKeys
  uid: number
  name: string
}

const wireBytes = (ch: string) => encoder.encode(JSON.stringify(ch)).length - 2 // minus the quotes

/** A long text goes as several messages of at most MAX_TEXT characters and MAX_TEXT_BYTES, cut at a space when there is one in the last fifth. */
export function splitText(text: string): string[] {
  const chars = Array.from(text)
  const out: string[] = []
  let at = 0

  while (at < chars.length) {
    const end = cutAtSpace(chars, at, fittingEnd(chars, at))
    out.push(chars.slice(at, end).join('').trim())
    at = end
  }

  return out.filter(Boolean)
}

/** The end of the longest message from `at`: MAX_TEXT characters or MAX_TEXT_BYTES, whichever comes first. */
function fittingEnd(chars: string[], at: number): number {
  let end = at

  for (let bytes = 0; end < chars.length && end - at < MAX_TEXT; end++) {
    bytes += wireBytes(chars[end])

    if (bytes > MAX_TEXT_BYTES) {
      break
    }
  }

  return end
}

/** Moves a cut in the middle of the text back to just after a space in the last fifth of the message, if there is one. */
function cutAtSpace(chars: string[], at: number, end: number): number {
  if (end >= chars.length) {
    return end
  }

  const floor = at + (end - at) * 0.8

  for (let i = end; i > floor; i--) {
    if (/\s/.test(chars[i - 1])) {
      return i
    }
  }

  return end
}

/** 53 random bits: a message id nobody can predict (the relay drops a repeated sender+id, so a stranger must not guess them). */
function randomCid() {
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2))

  return (hi & 0x1fffff) * 2 ** 32 + lo
}

/**
 * Says not yet echoed by the server: a half-open socket can swallow one before we notice. They are resent after a
 * reconnect (the server drops duplicates by uid+cid), with the time they were said.
 */
export function createOutbox(o: Sender) {
  const pending = new Map<number, { text: string; at: number }>() // at: when it was said

  function send(sock: WebSocket, cid: number, text: string, at: number) {
    const c = o.keys.encrypt({ u: o.uid, n: o.name.slice(0, MAX_NAME), t: text, c: cid, s: at })
    sock.send(JSON.stringify({ type: 'say', c, cid }))
  }

  return {
    say(sock: WebSocket, text: string) {
      for (const part of splitText(text)) {
        const cid = randomCid()
        const at = Date.now()
        pending.set(cid, { text: part, at })
        send(sock, cid, part, at)
      }
    },

    echoed(cid: number) {
      pending.delete(cid)
    },

    clear() {
      pending.clear()
    },

    /** Sends again what is younger than a minute; drops the rest and returns how many were dropped. */
    resend(sock: WebSocket): number {
      const now = Date.now()
      let dropped = 0

      for (const [cid, p] of pending) {
        if (now - p.at <= RESEND_WINDOW_MS) {
          send(sock, cid, p.text, p.at)
          continue
        }

        pending.delete(cid)
        dropped++
      }

      return dropped
    },
  }
}
