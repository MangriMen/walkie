// What the relay reports, written into the store and the feed. One set of handlers for the life of the app: the relay
// is silent after close(), so nothing of a room that was left gets here.
import type { Display } from '@/features/glasses'
import type { RelayMsg, Messages } from '@/features/messages'
import { type AppStore, type Conn, NO_NOTE, noteOf } from '@/features/status'
import { t, tr } from '@/shared/i18n'
import { utcDay } from '@/shared/utils'

import type { RelayEvents } from '../model/frames'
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

  return {
    kind: 'error',
    text: err ? () => t('retrying', { err: tr(err) }) : () => t('offlineRetrying'),
    fatal,
  }
}

export function createRoomEvents({
  store,
  messages,
  display,
  draft,
  putBack,
}: RoomEventsDeps): RelayEvents {
  function onReset() {
    messages.clear()
  }

  function onNotice(message: string) {
    if (message) {
      store.set({ note: noteOf(tr(message)) })
    }
  }

  /** A say the relay refused: if it was the typed message (or a part of it), the text goes back into the field. */
  function onRefused(text: string) {
    const typed = draft.take(text)

    if (typed) {
      putBack(typed)
    }
  }

  /** A daily limit: told at the join, after the message that used it up, or with a refusal (onRefused then). */
  function onLimit(message: string) {
    store.set({ limit: message, limitDay: utcDay(), note: noteOf(message ? tr(message) : '') })
  }

  function onQuota(left: number, cap: number) {
    store.set({ roomLeft: left, roomLeftDay: utcDay(), roomCap: cap || store.get().roomCap })
  }

  function onUndelivered() {
    store.set({ note: noteOf(t('notDelivered')) })
  }

  function onTruncated() {
    store.set({ note: noteOf(t('historyTruncated')) })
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

  return {
    onReset,
    onNotice,
    onLimit,
    onRefused,
    onQuota,
    onUndelivered,
    onMembers,
    onTruncated,
    onMsg,
    onState,
  }
}
