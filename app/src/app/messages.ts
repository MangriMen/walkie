// The messages of the room as the app keeps them: the last 100, drawn on the phone at most once per frame.
import type { RelayMsg } from '../shared/types'
import { setFeed } from '../ui'
import { state } from './state'

const KEEP = 100

export function createMessages() {
  const list: RelayMsg[] = []
  let frame = 0

  /** A reconnect delivers up to 100 messages in a burst: draw once per frame, not once per message. */
  function render() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      setFeed(list, state.myUid)
    })
  }

  return {
    /** The live list; the glasses display reads it too. */
    list,
    render,
    add(m: RelayMsg) {
      list.push(m)
      if (list.length > KEEP) list.shift()
      render()
    },
    clear() {
      list.length = 0
      render()
    },
  }
}

export type Messages = ReturnType<typeof createMessages>
