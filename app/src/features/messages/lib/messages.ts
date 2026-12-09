// The messages of the room as the app keeps them: the last 100, drawn on the phone at most once per frame.
import type { RelayMsg } from '../model/message'

const KEEP = 100

export interface MessagesDeps {
  /** Our own user id, read when drawing (our messages are drawn as ours). */
  myUid(): number
  /** Draws the list on the phone (ui.showFeed): it is the live list, so it is copied there. */
  show(msgs: readonly RelayMsg[], myUid: number): void
}

export function createMessages({ myUid, show }: MessagesDeps) {
  const list: RelayMsg[] = []
  let generation = 0 // bumped by clear(): the list is replaced as a whole (another room, a server reset)
  let added = 0 // messages added since the last clear(); the list keeps only the last KEEP
  let frame = 0

  /** A reconnect delivers up to 100 messages in a burst: draw once per frame, not once per message. */
  function render() {
    if (frame) {
      return
    }

    frame = requestAnimationFrame(() => {
      frame = 0
      show(list, myUid())
    })
  }

  return {
    /** The live list; the glasses display reads it too (with `generation` and `added`: glasses/model/feedView.ts Feed). */
    list,

    get generation() {
      return generation
    },

    get added() {
      return added
    },

    render,

    add(m: RelayMsg) {
      list.push(m)
      added++

      if (list.length > KEEP) {
        list.shift()
      }

      render()
    },

    clear() {
      list.length = 0
      generation++
      added = 0
      render()
    },
  }
}

export type Messages = ReturnType<typeof createMessages>
