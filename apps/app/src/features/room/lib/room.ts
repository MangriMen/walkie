// The room's life: joining by a secret, leaving, rejoining the saved room at startup. The wait for the keys and the
// relay of the room: roomLink.ts (a newer join or Leave aborts a join still waiting, and closes the relay before).
// What the relay reports goes to the store through roomEvents.ts; what is kept between starts, through roomStorage.ts.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

import type { Display } from '@/features/glasses'
import type { Messages } from '@/features/messages'
import type { Ptt } from '@/features/speech'
import { type AppStore, LABEL_DERIVING, type Msg } from '@/features/status'

import { createRoomStorage } from '../api/roomStorage'
import { secretOk } from '../model/crypto'
import { createDraft, formNotice, type JoinForm } from '../model/roomForm'
import { createRoomEvents, linkPatch } from './roomEvents'
import { createRoomLink } from './roomLink'

/** What the room shows on the phone besides the store (main.ts hands in the ui functions). */
export interface RoomView {
  /** Fills in the saved server and key (a field the user is already typing in is kept); returns the form as it is now. */
  fill(saved: JoinForm): JoinForm
  /** Puts a refused typed message back into the field (unless something new was typed meanwhile). */
  putBack(text: string): void
}

export interface RoomDeps {
  bridge: EvenAppBridge
  store: AppStore
  messages: Messages
  ptt: Ptt
  display: Display
  view: RoomView
}

export type Room = ReturnType<typeof createRoom>

/** Sends a transcript or a typed text. false = not sent (the daily limit, or not connected right now). */
function sayText(
  link: ReturnType<typeof createRoomLink>,
  draft: ReturnType<typeof createDraft>,
  text: string,
  fromField: boolean,
): boolean {
  const sent = link.say(text)

  if (sent && fromField) {
    draft.keep(text)
  }

  return sent
}

export function createRoom({ bridge, store, messages, ptt, display, view }: RoomDeps) {
  const storage = createRoomStorage(bridge)
  const draft = createDraft()
  const events = createRoomEvents({ store, messages, display, draft, putBack: view.putBack })
  const link = createRoomLink({ bridge, store, storage, events, failed: leave })
  let touched = false // a room was joined or left (by hand, or by the restore itself): restore must not rejoin

  // --- the room on screen ---

  /**
   * Shows `code` ('' = the join screen, with `notice` under the form) with nothing of the room before; a join goes on
   * with link.join().
   */
  function enter(code: string, notice: Msg = '') {
    ptt.leave() // leaving or switching rooms mid-recording: stop the mic and drop the transcript
    link.stop() // the room we are in, or the join still waiting
    messages.clear()
    touched = true

    store.set({
      room: code,
      roomLabel: LABEL_DERIVING,
      members: 0,
      joinNotice: notice,
      limit: '',
      roomLeft: -1,
      roomCap: 0,
    })
  }

  /** Back to the join screen; `notice` says why when it was not a tap on Leave. */
  function leave(notice: Msg = '') {
    enter('', notice)
    storage.saveRoom('')
    store.set(linkPatch({ kind: 'none' }))
  }

  // --- the forms and the start ---

  /** The Join button. The form is checked first, and kept on its own: it survives Leave. Resolves once connecting. */
  async function submit(code: string, form: JoinForm) {
    const notice = formNotice(form)

    if (notice) {
      return store.set({ joinNotice: notice })
    }

    storage.saveForm(form)
    enter(code)
    await link.join({ code, form, auto: false })
  }

  /** At startup: fill in the saved server and key, and rejoin the saved room. */
  async function restore() {
    const saved = await storage.load()

    if (!saved) {
      return
    }

    const form = view.fill(saved)

    if (store.get().room || touched) {
      return // joined (or joined and left) by hand while the storage was being read
    }

    if (secretOk(saved.room)) {
      enter(saved.room)
      void link.join({ code: saved.room, form, auto: true })
    } else if (saved.room) {
      storage.saveRoom('') // a code from an older format: do not rejoin it
    }
  }

  // --- the public object ---

  return {
    submit,
    /** The Leave button. */
    leave: () => leave(),
    restore,
    say: (text: string, fromField = false) => sayText(link, draft, text, fromField),
    /** The app is back in the foreground: reconnect now, or check the link. */
    wake: link.wake,
    /** The page goes away. */
    close: link.stop,
  }
}
