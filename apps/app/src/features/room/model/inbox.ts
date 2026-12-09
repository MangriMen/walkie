// What has come in from the relay: where we are in the room's history (last id, the relay's epoch) and which messages
// were already shown (across a server restart too). In memory only: a fresh start gets the room's whole history.
import type { RelayMsg } from '@/features/messages'

import type { RoomKeys } from './crypto'

// (sender, cid) pairs remembered against replays.
const SEEN_MAX = 1000

/** A frame from the relay, as parsed: nothing in it is trusted. */
type Frame = any

/** Where a message goes once it passes the checks. */
export interface InboxSink {
  /** Our own say came back from the relay: it is delivered. */
  echoed(cid: number): void
  /** Messages the room can still take today (said with every live message). */
  quota(left: number): void
  msg(m: RelayMsg): void
}

export function createInbox(keys: RoomKeys, uid: number, sink: InboxSink) {
  let lastSeenId = 0
  let epoch = ''
  const seen = new Set<string>() // (sender, cid) already shown

  /** false = this (sender, cid) was already shown: a relay could replay a message under a new id. */
  function firstSight(id: string): boolean {
    if (seen.has(id)) {
      return false
    }

    seen.add(id)

    if (seen.size > SEEN_MAX) {
      seen.delete(seen.values().next().value as string)
    }

    return true
  }

  return {
    /** What the join frame tells the relay: send what came after this. */
    position: () => ({ lastSeenId, epoch }),

    /**
     * The relay's epoch at a join. true = the server restarted: the history starts over (ids from 1). What was shown
     * stays seen: the relay only says it restarted, and could then replay old messages under new ids. A message of
     * the new epoch has a new random cid, so it still shows.
     */
    joined(next: string): boolean {
      const reset = next !== epoch
      epoch = next

      if (reset) {
        lastSeenId = 0
      }

      return reset
    },

    /** A "msg" frame: decrypted and passed on once, in id order. */
    msg(m: Frame) {
      if (!Number.isSafeInteger(m.id) || m.id <= lastSeenId) {
        // Not a safe integer: 1e300 as the position would silence the room for good, a string would go back in the
        // join. A huge safe id (MAX_SAFE_INTEGER) still silences it, as a relay can anyway by not forwarding.
        return
      }

      lastSeenId = m.id

      if (Number.isSafeInteger(m.left) && m.left >= 0) {
        sink.quota(m.left)
      }

      const p = typeof m.c === 'string' ? keys.decrypt(m.c) : null

      if (!p) {
        return console.warn('relay: a message that does not decrypt was dropped') // wrong key, damaged or forged
      }

      if (p.u === uid) {
        sink.echoed(p.c)
      }

      if (!firstSight(`${p.u}:${p.c}`)) {
        return // from the ciphertext: the relay's own uid field proves nothing
      }

      sink.msg({ id: m.id, uid: p.u, name: p.n, text: p.t, ts: Math.floor(p.s / 1000), cid: p.c })
    },
  }
}
