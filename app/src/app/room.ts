// The room's life: joining by a secret, leaving, rejoining the saved room at startup. What the relay reports goes to
// the store through roomEvents.ts; what is kept between starts, through roomStorage.ts.
//
// A join waits a second or two for the keys (key stretching) and for the glasses to say who the user is. A newer
// join, or Leave, aborts that wait (AbortSignal); once connected, the room's relay is closed by the next join or
// Leave, and a closed relay reports nothing more.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { Display } from '../glasses/display'
import { queued } from '../platform/bridge'
import { type RoomKeys, cryptoInfo, deriveRoom, secretOk } from '../room/crypto'
import { type RelayClient, relayUrl, startRelay } from '../room/relay'
import { t, tr } from '../shared/i18n'
import type { JoinForm } from '../shared/types'
import { abortable, fallbackUid } from '../shared/util'
import type { Ptt } from '../speech/ptt'
import { type AppStore, type Msg, limitNow } from '../state/model'
import type { Messages } from './messages'
import { createRoomEvents, linkPatch } from './roomEvents'
import { createDraft, formNotice } from './roomForm'
import { type SavedRoom, createRoomStorage } from './roomStorage'

/** What the room shows on the phone besides the store (main.ts hands in the ui functions). */
export interface RoomView {
  /** The room screen for `code`, or the join screen (''). */
  show(code: string): void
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

/** One join: the room and how it was started. */
interface Joining {
  code: string
  form: JoinForm
  /** Rejoining the saved room at startup, not a tap on Join. */
  auto: boolean
}

/** What a join waits for before it connects. */
interface Ready {
  keys: RoomKeys
  uid: number
  name: string
}

export type Room = ReturnType<typeof createRoom>

// oxlint-disable-next-line eslint/max-lines-per-function -- a factory: its state and short inner functions live in one closure
export function createRoom({ bridge, store, messages, ptt, display, view }: RoomDeps) {
  const storage = createRoomStorage(bridge)
  const draft = createDraft()
  const events = createRoomEvents({ store, messages, display, draft, putBack: view.putBack })

  let relay: RelayClient | null = null // the link of the room we are in
  let waiting: AbortController | null = null // a join still waiting for the keys or the user info
  let touched = false // a room was joined or left (by hand, or by the restore itself): restore must not rejoin

  // --- the room on screen ---

  /** Ends the room we are in, or the join still waiting: the mic stops, the link closes, the feed empties. */
  function quit() {
    waiting?.abort()
    waiting = null
    ptt.leave() // leaving or switching rooms mid-recording: stop the mic and drop the transcript
    relay?.close()
    relay = null
    messages.clear()
  }

  /** Shows `code` ('' = the join screen, with `notice` under the form) with nothing of the room before. */
  function enter(code: string, notice: Msg = '') {
    quit()
    touched = true
    store.set({ room: code, roomLabel: '…', members: 0, joinNotice: notice, limit: '', roomLeft: -1, roomCap: 0 })
    view.show(code)
  }

  /** Back to the join screen; `notice` says why when it was not a tap on Leave. */
  function leave(notice: Msg = '') {
    enter('', notice)
    storage.saveRoom('')
    store.set(linkPatch({ kind: 'none' }))
  }

  // --- joining ---

  async function join(j: Joining) {
    enter(j.code)
    store.set(linkPatch({ kind: 'connecting' }))
    const ctl = new AbortController()
    waiting = ctl

    const ready = await prepare(j.code, ctl.signal).catch(err => keysFailed(err, ctl.signal))

    if (!ready) {
      return
    }

    waiting = null
    storage.saveRoom(j.code)
    connect(j, ready)
  }

  /**
   * The room id and the keys come from the secret (the secret never leaves the phone); the user info is asked
   * meanwhile, it does not depend on the keys. Rejects when aborted.
   */
  async function prepare(code: string, signal: AbortSignal): Promise<Ready> {
    const user = whoAmI()
    const keys = await abortable(deriveRoom(code), signal)
    store.set({ roomLabel: keys.check, crypto: cryptoInfo() })

    const { uid, name } = await abortable(user, signal)
    store.set({ myUid: uid }) // also when getUserInfo failed: our own messages must still be recognised as ours

    return { keys, uid, name }
  }

  async function whoAmI(): Promise<{ uid: number; name: string }> {
    try {
      const info = await queued(() => bridge.getUserInfo())

      return { uid: Number(info.uid) || fallbackUid(), name: info.name } // the simulator returns the id as a string
    } catch (err) {
      console.error('bridge getUserInfo failed:', err)

      return { uid: fallbackUid(), name: '' }
    }
  }

  /** null: the join was aborted (a later join or Leave took over), or the device cannot derive keys (back to the join screen). */
  function keysFailed(err: unknown, signal: AbortSignal): null {
    if (signal.aborted) {
      return null
    }

    console.error('key derivation failed:', err)
    leave(() => t('noCrypto'))

    return null
  }

  function connect(j: Joining, { keys, uid, name }: Ready) {
    relay = startRelay({
      url: relayUrl(j.form.server),
      keys,
      key: j.form.key,
      uid,
      name: name || `u${uid}`,
      ...events,
      onState: (ok, err, fatal) => linkChanged(j, ok, err, fatal),
    })
  }

  function linkChanged(j: Joining, ok: boolean, err: string, fatal: boolean) {
    // The saved room cannot be rejoined (e.g. the server now wants a key): back to the join screen, saying why.
    if (fatal && j.auto) {
      return leave(() => t('cannotRejoin', { code: j.code, err: tr(err) }))
    }

    events.onState(ok, err, fatal)
  }

  // --- the forms and the start ---

  /** The Join button. The form is checked first, and kept on its own: it survives Leave. Resolves once connecting. */
  async function submit(code: string, form: JoinForm) {
    const notice = formNotice(form)

    if (notice) {
      return store.set({ joinNotice: notice })
    }

    storage.saveForm(form)
    await join({ code, form, auto: false })
  }

  /** At startup: fill in the saved server and key, and rejoin the saved room. */
  async function restore() {
    let saved: SavedRoom

    try {
      saved = await storage.load()
    } catch (err) {
      return console.error('getLocalStorage failed:', err)
    }

    const form = view.fill(saved)

    if (store.get().room || touched) {
      return // joined (or joined and left) by hand while the storage was being read
    }

    if (secretOk(saved.room)) {
      void join({ code: saved.room, form, auto: true })
    } else if (saved.room) {
      storage.saveRoom('') // a code from an older format: do not rejoin it
    }
  }

  /** Sends a transcript or a typed text. false = not connected right now. */
  function say(text: string, fromField = false): boolean {
    if (limitNow(store.get())) {
      return false // the status line says why
    }

    const sent = relay?.say(text) ?? false

    if (sent && fromField) {
      draft.keep(text)
    }

    return sent
  }

  // --- the public object ---

  return {
    submit,
    /** The Leave button. */
    leave: () => leave(),
    restore,
    say,
    /** The app is back in the foreground: reconnect now, or check the link. */
    wake: () => relay?.wake(),
    /** The page goes away. */
    close: () => {
      waiting?.abort()
      relay?.close()
    },
  }
}
