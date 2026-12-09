// The link of the room we are in. A join waits a second or two for the keys (key stretching) and for the glasses to
// say who the user is, then connects the room's relay. A newer join, or Leave, aborts that wait (AbortSignal); once
// connected, the room's relay is closed by the next join or Leave, and a closed relay reports nothing more. The room
// on screen (the store, the feed, the forms): room.ts.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

import { type AppStore, type Msg, limitNow } from '@/features/status'
import { queued } from '@/platform/bridge'
import { t, tr } from '@/shared/i18n'
import { abortable, fallbackUid } from '@/shared/utils'

import { type RelayClient, type RelayEvents, relayUrl, startRelay } from '../api/relay'
import type { RoomStorage } from '../api/roomStorage'
import { type RoomKeys, cryptoInfo, deriveRoom } from '../model/crypto'
import type { JoinForm } from '../model/roomForm'
import { linkPatch } from './roomEvents'

/** One join: the room and how it was started. */
export interface Joining {
  code: string
  form: JoinForm
  /** Rejoining the saved room at startup, not a tap on Join. */
  auto: boolean
}

export interface RoomLinkDeps {
  bridge: EvenAppBridge
  store: AppStore
  storage: RoomStorage
  /** What the relay reports goes here (roomEvents.ts). */
  events: RelayEvents
  /** The join cannot go on: back to the join screen, `notice` says why. */
  failed(notice: Msg): void
}

/** What a join waits for before it connects. */
interface Ready {
  keys: RoomKeys
  uid: number
  name: string
}

export function createRoomLink({ bridge, store, storage, events, failed }: RoomLinkDeps) {
  let relay: RelayClient | null = null // the link of the room we are in
  let waiting: AbortController | null = null // a join still waiting for the keys or the user info

  /** The link is "connecting" while it waits for the keys and the user info (an abort ends it quietly), then connects. */
  async function join(j: Joining) {
    store.set(linkPatch({ kind: 'connecting' }))
    const ctl = new AbortController()
    waiting = ctl

    const ready = await prepare(bridge, store, j.code, ctl.signal).catch(err =>
      keysFailed(err, ctl.signal),
    )

    if (!ready) {
      return
    }

    waiting = null
    storage.saveRoom(j.code)
    connect({ ...j }, ready) // a copy: `auto` ends with the first connection (linkChanged)
  }

  /** null: the join was aborted (a later join or Leave took over), or the device cannot derive keys (back to the join screen). */
  function keysFailed(err: unknown, signal: AbortSignal): null {
    if (signal.aborted) {
      return null
    }

    console.error('key derivation failed:', err)
    failed(() => t('noCrypto'))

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
      return failed(() => t('cannotRejoin', { code: j.code, err: tr(err) }))
    }

    // Once joined, a later refusal is a plain error of the room we are in, not a failed rejoin.
    j.auto &&= !ok
    events.onState(ok, err, fatal)
  }

  return {
    join,

    /** Ends the link of the room, or the join still waiting (Leave, another room, the page goes away). */
    stop() {
      waiting?.abort()
      waiting = null
      relay?.close()
      relay = null
    },

    /** Sends a transcript or a typed text. false = not sent: the daily limit is reached, or not connected right now. */
    say(text: string): boolean {
      if (limitNow(store.get())) {
        return false // the status line says why
      }

      return relay?.say(text) ?? false
    },

    /** The app is back in the foreground: reconnect now, or check the link. */
    wake: () => relay?.wake(),
  }
}

/**
 * What a join waits for. The room id and the keys come from the secret (the secret never leaves the phone); the user
 * info is asked meanwhile, it does not depend on the keys. The room's check code and our id go into the store as soon
 * as they are known. Rejects when aborted.
 */
async function prepare(
  bridge: EvenAppBridge,
  store: AppStore,
  code: string,
  signal: AbortSignal,
): Promise<Ready> {
  const user = whoAmI(bridge)
  const keys = await abortable(deriveRoom(code), signal)
  store.set({ roomLabel: keys.check, crypto: cryptoInfo() })

  const { uid, name } = await abortable(user, signal)
  store.set({ myUid: uid }) // also when getUserInfo failed: our own messages must still be recognised as ours

  return { keys, uid, name }
}

/** Who the user is, as the glasses account says; a stable per-install id when it cannot be asked. */
async function whoAmI(bridge: EvenAppBridge): Promise<{ uid: number; name: string }> {
  try {
    const info = await queued(() => bridge.getUserInfo())

    return { uid: Number(info.uid) || fallbackUid(), name: info.name } // the simulator returns the id as a string
  } catch (err) {
    console.error('bridge getUserInfo failed:', err)

    return { uid: fallbackUid(), name: '' }
  }
}
