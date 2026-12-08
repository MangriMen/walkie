// The room: joining by a secret, the relay connection, and what is kept in the bridge storage.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { Display } from '../glasses/display'
import { queued } from '../glasses/queue'
import { deriveRoom, secretOk } from '../room/crypto'
import { KEY_RE, checkRelayUrl, relayUrl, startRelay, type RelayClient } from '../room/relay'
import { t, tr } from '../shared/i18n'
import { fallbackUid } from '../shared/util'
import type { Ptt } from '../speech/ptt'
import { getKey, getServer, restoreTyped, setKey, setRoomView, setServer } from '../ui'
import type { Messages } from './messages'
import { limitNow, state } from './state'
import type { Status } from './status'

export interface RoomDeps {
  bridge: EvenAppBridge
  status: Status
  messages: Messages
  ptt: Ptt
  display: Display
}

export function createRoom({ bridge, status, messages, ptt, display }: RoomDeps) {
  let relay: RelayClient | null = null
  let gen = 0 // a newer join() cancels an older one that is still awaiting the keys or the storage

  let typed = { text: '', at: 0 } // the last typed message: put back in the field if the relay refuses it
  const restoreDraft = () => {
    if (typed.text && Date.now() - typed.at < 10000) restoreTyped(typed.text)
    typed = { text: '', at: 0 }
  }
  const store = (key: string, value: string) => void queued(() => bridge.setLocalStorage(key, value))

  /** Join a room by its secret ('' = leave). auto: rejoining the room saved in the bridge storage at startup. */
  async function join(code: string, auto = false) {
    const mine = ++gen
    const stale = () => mine !== gen
    const server = getServer()
    const key = getKey()
    ptt.leave() // leaving or switching rooms mid-recording: stop the mic and drop the transcript
    relay?.close()
    relay = null
    messages.clear()
    Object.assign(state, { room: code, roomLabel: '…', members: 0, joinNotice: '', limit: '', roomLeft: -1, roomCap: 0 })
    setRoomView(code)
    if (!code) {
      store('room', '')
      status.set({ conn: '' })
      return
    }
    status.set({ conn: 'connecting' })

    // The room id and the keys come from the secret (a second or two of key stretching). The secret never leaves the phone.
    // The user info is asked meanwhile: it does not depend on the keys.
    const userInfo = queued(() => bridge.getUserInfo()).catch(err => {
      console.error('bridge getUserInfo failed:', err)
      return { uid: 0, name: '' }
    })
    let keys: Awaited<ReturnType<typeof deriveRoom>>
    try {
      keys = await deriveRoom(code)
    } catch (err) {
      console.error('key derivation failed:', err)
      if (!stale()) {
        void join('')
        state.joinNotice = () => t('noCrypto')
        status.update()
      }
      return
    }
    if (stale()) return
    state.roomLabel = keys.check

    const info = await userInfo
    const uid = Number(info.uid) || fallbackUid() // the simulator returns the id as a string: the cipher wants a number
    const name = info.name
    state.myUid = uid // also when getUserInfo failed: our own messages must still be recognised as ours
    if (stale()) return // a later join or Leave won: it must not be overwritten in the storage
    store('room', code)

    relay = startRelay({
      url: relayUrl(server),
      keys,
      key,
      uid,
      name: name || `u${uid}`,
      onReset() {
        if (!stale()) messages.clear()
      },
      onNotice(message) {
        if (!stale() && message) status.set({ note: tr(message) })
      },
      onLimit(message) {
        if (stale()) return
        state.limit = message
        state.limitDay = new Date().toISOString().slice(0, 10)
        if (message) restoreDraft() // a typed message the relay just refused goes back into the field
        status.set({ note: message ? tr(message) : '' })
      },
      onQuota(left, cap) {
        if (stale()) return
        state.roomLeft = left
        state.roomLeftDay = new Date().toISOString().slice(0, 10)
        if (cap) state.roomCap = cap
        status.update() // the glasses header follows with the message itself (onMsg)
      },
      onUndelivered() {
        if (!stale()) status.set({ note: t('notDelivered') })
      },
      onMembers(n) {
        if (!stale()) state.members = n
      },
      onMsg(m) {
        if (stale()) return
        if (m.uid !== state.myUid) state.members = Math.max(state.members, 2)
        messages.add(m)
        display.schedule()
      },
      onState(ok, err, fatal) {
        if (stale()) return
        if (fatal && auto) {
          // the saved room cannot be rejoined (e.g. the server now wants a key): back to the join screen
          void join('')
          state.joinNotice = () => t('cannotRejoin', { code, err: tr(err) })
          status.update()
          return
        }
        // a fatal error stays on screen (no retries; Leave goes back); others keep the server's text while retrying
        status.set({
          conn: ok ? 'ok' : fatal ? () => tr(err) : err ? () => t('retrying', { err: tr(err) }) : () => t('offlineRetrying'),
        })
      },
    })
  }

  /**
   * The Join button. The server address and the access key are checked first and kept in the bridge storage on
   * their own, so they survive Leave and are filled in at the next start even without a saved room.
   */
  function submit(code: string) {
    const server = getServer()
    const key = getKey()
    state.joinNotice = !checkRelayUrl(relayUrl(server)) ? () => t('badServer') : key && !KEY_RE.test(key) ? () => t('badKey') : ''
    if (state.joinNotice) return status.update()
    store('server', server)
    store('relayKey', key)
    void join(code)
  }

  /** At startup: fill in the saved server and key, and rejoin the saved room. */
  async function restore() {
    try {
      const saved = async (key: string) => (await queued(() => bridge.getLocalStorage(key))) || ''
      const server = await saved('server')
      if (!getServer()) setServer(server) // unless the user is already typing one
      const key = await saved('relayKey')
      if (!getKey()) setKey(key)
      const room = await saved('room')
      if (state.room || gen !== 0) return // joined (or joined and left) by hand while the storage was being read
      if (secretOk(room)) void join(room, true)
      else if (room) store('room', '') // a code from an older format: do not rejoin it
    } catch (err) {
      console.error('getLocalStorage failed:', err)
    }
  }

  return {
    join,
    submit,
    restore,
    /** Sends a transcript or a typed text. false = not connected right now. */
    say: (text: string, fromField = false) => {
      if (limitNow()) return false // the status line says why
      const sent = relay?.say(text) ?? false
      if (sent && fromField) typed = { text, at: Date.now() }
      return sent
    },
    /** The app is back in the foreground: reconnect now, or check the link. */
    wake: () => relay?.wake(),
    close: () => relay?.close(),
  }
}

export type Room = ReturnType<typeof createRoom>
