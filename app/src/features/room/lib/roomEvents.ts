// What the relay reports, written into the store and the feed. One set of handlers for the life of the app: the relay
// is silent after close(), so nothing of a room that was left gets here.
import type { Display } from '@/features/glasses'
import type { RelayEvents } from '../api/relay'
import { t, tr } from '@/shared/i18n'
import type { RelayMsg } from '@/features/messages'
import { utcDay } from '@/shared/utils'
import { type AppStore, type Conn, NO_NOTE, noteOf } from '@/features/status'
import type { Messages } from '@/features/messages'
import type { Draft } from '../model/roomForm'

export interface RoomEventsDeps {
  store: AppStore
  messages: Messages
  display: Display
  /** The typed message just sent, and where it goes back when the relay refuses it. */
  draft: Draft
  putBack(text: string): void
}

/** The store patch for a change of the link: it also ends the header note. */
export const linkPatch = (conn: Conn) => ({ conn, note: NO_NOTE })

/** The link as the relay reports it: a fatal error stays on screen (no retries; Leave goes back), others keep the
 *  server's text while retrying. */
export function linkState(ok: boolean, err: string, fatal: boolean): Conn {
  if (ok) {
    return { kind: 'ok' }
  }

  if (fatal) {
    return { kind: 'error', text: () => tr(err), fatal }
  }

  return { kind: 'error', text: err ? () => t('retrying', { err: tr(err) }) : () => t('offlineRetrying'), fatal }
}

export function createRoomEvents({ store, messages, display, draft, putBack }: RoomEventsDeps): RelayEvents {
  function onReset() {
    messages.clear()
  }

  function onNotice(message: string) {
    if (message) {
      store.set({ note: noteOf(tr(message)) })
    }
  }

  function onLimit(message: string) {
    const refused = message ? draft.take() : '' // a typed message the relay just refused goes back into the field

    if (refused) {
      putBack(refused)
    }

    store.set({ limit: message, limitDay: utcDay(), note: noteOf(message ? tr(message) : '') })
  }

  function onQuota(left: number, cap: number) {
    store.set({ roomLeft: left, roomLeftDay: utcDay(), roomCap: cap || store.get().roomCap })
  }

  function onUndelivered() {
    store.set({ note: noteOf(t('notDelivered')) })
  }

  function onMembers(n: number) {
    store.set({ members: n })
  }

  function onMsg(m: RelayMsg) {
    const { myUid, members } = store.get()

    if (m.uid !== myUid && members < 2) {
      store.set({ members: 2 }) // somebody else is here
    }

    messages.add(m)
    display.schedule()
  }

  function onState(ok: boolean, err: string, fatal: boolean) {
    store.set(linkPatch(linkState(ok, err, fatal)))
  }

  return { onReset, onNotice, onLimit, onQuota, onUndelivered, onMembers, onMsg, onState }
}
