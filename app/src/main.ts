import { waitForEvenAppBridge, OsEventTypeList } from '@evenrealities/even_hub_sdk'
import type { SttClient } from './asr/stt'
import { startLocalStt } from './asr/localStt'
import { langLabel } from './asr/modelStore'
import { checkRelayUrl, KEY_RE, relayUrl, startRelay, type RelayClient, type RelayMsg } from './relay'
import { deriveRoom, secretOk } from './crypto'
import { createPtt } from './ptt'
import { queued, createPage, createDisplay } from './glasses'
import { speech, mountSpeechSettings } from './speechSettings'
import { getServer, setServer, getKey, setKey, mountUi, setStatus, setNotice, setRoomHandler, setRoomView, setFeed, showSpeechButton } from './ui'
import { errText } from './util'

mountUi()

// Start loading the speech model now: the BLE round-trips below take seconds and do not depend on it.
// The callbacks are hoisted declarations. Text only comes after a recording, but the worker can die (or fail
// to start) before `bridge`, `ptt` and the display exist: such an error is held until they do (see `booted`).
let booted = false
let earlyError: unknown = null
let earlyLocal: ReturnType<typeof startLocalStt> | null = startLocalStt(speech.model, speech.whisperLang, t => onText(t), e => onError(e))

const bridge = await waitForEvenAppBridge()

// UI state, declared up front: updateStatus() may run before the rest of the module has initialised.
let conn = '' // '' = no room, 'connecting', 'ok', or an error text
let note = '' // short hint in the glasses header, cleared by the next state change
let sttError = '' // sticky until the next recording
let joinNotice = '' // why we are back on the join screen (bad server address, access denied); cleared by a join
let room = '' // the room secret as typed; '' = none
let roomLabel = '' // its short check code: the same on every phone with the right secret
let members = 0 // people in the room as far as we know (0 = unknown)
let modelState: 'loading' | 'ready' | 'failed' | 'missing' = 'loading' // on-phone speech model
let stt: SttClient | null = null
let relay: RelayClient | null = null

const ptt = createPtt({
  mic: on => bridge.audioControl(on),
  recognizer: () => stt,
  outbox: () => relay,
  changed(phase, hint) {
    if (phase === 'rec') sttError = '' // a new recording clears the last error
    setState({ note: hint })
  },
})

const NO_ROOM = 'Enter room secret on phone'

// Remembered, so a speech model becoming ready does not clear this error (see startStt).
const pageError = await createPage(bridge, NO_ROOM)
if (pageError) {
  sttError = pageError
  updateStatus()
}

const feed: RelayMsg[] = []

// The header is derived from state, so reconnects cannot overwrite "listening…".
function header(): string {
  if (!room) return NO_ROOM
  if (ptt.phase === 'rec') return `#${roomLabel} listening… (tap to send)`
  if (ptt.phase === 'stt') return `#${roomLabel} transcribing…`
  if (conn === 'ok') return `#${roomLabel} ${langLabel(speech.model)} · ${note || 'tap to talk'}`
  return `#${roomLabel} ${conn === 'connecting' ? 'connecting…' : conn}`
}
const display = createDisplay(bridge, header, feed)
booted = true
if (earlyError !== null) onError(earlyError)

// ---- phone status line ---------------------------------------------------------------------------

function updateStatus() {
  if (!room) return setNotice(joinNotice || sttError)
  if (ptt.phase === 'rec') setStatus('listening', 'Recording…')
  else if (ptt.phase === 'stt') setStatus('connecting', 'Transcribing…')
  else if (sttError) setStatus('error', sttError)
  else if (conn === 'ok') setStatus('paused', `Connected · check ${roomLabel}${members === 1 ? ' · only you here' : ''}`)
  else if (conn === 'connecting') setStatus('connecting', 'Connecting…')
  else setStatus('error', conn || 'Reconnecting…')
}

/** Redraws the phone status and the glasses header. The header note is cleared unless given. */
function setState(patch: { conn?: string; note?: string }) {
  conn = patch.conn ?? conn
  note = patch.note ?? ''
  updateStatus()
  display.schedule()
}

// ---- room ----------------------------------------------------------------------------------------

// The room code is typed on the phone (glasses have no keyboard) and kept in bridge storage.
let myUid = -1
// Redraw the phone feed at most once per frame: a reconnect delivers up to 100 messages in a burst.
let feedFrame = 0
function scheduleFeedRender() {
  if (feedFrame) return
  feedFrame = requestAnimationFrame(() => {
    feedFrame = 0
    setFeed(feed, myUid)
  })
}
let joinGen = 0 // a newer joinRoom call cancels an older one that is still awaiting storage

/** Join a room by its secret ('' = leave). auto: rejoining the room saved in bridge storage at startup. */
async function joinRoom(code: string, auto = false) {
  const gen = ++joinGen
  const server = getServer()
  const key = getKey()
  ptt.leave() // leaving or switching rooms mid-recording: stop the mic and drop the transcript
  relay?.close()
  relay = null
  feed.length = 0
  room = code
  roomLabel = '…'
  members = 0
  joinNotice = ''
  setRoomView(code)
  scheduleFeedRender()
  if (!code) {
    void queued(() => bridge.setLocalStorage('room', ''))
    setState({ conn: '' })
    return
  }
  setState({ conn: 'connecting' })
  // The room id and the keys come from the secret (a second or two of key stretching). The secret never leaves the phone.
  let keys: Awaited<ReturnType<typeof deriveRoom>>
  try {
    keys = await deriveRoom(code)
  } catch (err) {
    console.error('key derivation failed:', err)
    if (gen === joinGen) {
      void joinRoom('')
      joinNotice = 'Could not set up encryption on this device'
      updateStatus()
    }
    return
  }
  if (gen !== joinGen) return
  roomLabel = keys.check
  let uid = 0
  let name = ''
  try {
    const user = await queued(() => bridge.getUserInfo())
    uid = user.uid
    name = user.name
  } catch (err) {
    console.error('bridge getUserInfo failed:', err)
  }
  myUid = uid // also when getUserInfo failed: our own messages must still be recognised as ours
  if (gen !== joinGen) return // a later join or Leave won: it must not be overwritten in storage
  void queued(() => bridge.setLocalStorage('room', code))
  relay = startRelay({
    url: relayUrl(server),
    keys,
    key,
    uid,
    name: name || `u${uid}`,
    onReset() {
      if (gen !== joinGen) return
      feed.length = 0
      scheduleFeedRender()
    },
    onMembers(n) {
      if (gen !== joinGen) return
      members = n
    },
    onMsg(m) {
      if (gen !== joinGen) return
      if (m.uid !== myUid) members = Math.max(members, 2)
      feed.push(m)
      if (feed.length > 100) feed.shift()
      scheduleFeedRender()
      display.schedule()
    },
    onState(ok, err, fatal) {
      if (gen !== joinGen) return
      if (fatal && auto) {
        // the saved room cannot be rejoined (e.g. the server now wants a key): back to the join screen
        void joinRoom('')
        joinNotice = `Could not rejoin ${code}: ${err}`
        updateStatus()
        return
      }
      // a fatal error stays on screen (no retries; Leave goes back); others keep the server's text while retrying
      setState({ conn: ok ? 'ok' : fatal ? err : err ? `${err}, retrying…` : 'offline, retrying…' })
    },
  })
}

// ---- speech recognition --------------------------------------------------------------------------

function onText(text: string) {
  ptt.onText(text)
}
function onError(err: unknown) {
  if (!booted) {
    earlyError = err // shown once the page and the push-to-talk state exist
    return
  }
  ptt.fail()
  sttError = `STT error: ${errText(err)}`
  setState({})
  console.error('STT error:', err)
}
function startStt() {
  stt?.close()
  modelState = 'loading'
  const local = earlyLocal ?? startLocalStt(speech.model, speech.whisperLang, onText, onError)
  earlyLocal = null
  stt = local
  local.ready.then(
    () => {
      if (stt !== local) return
      modelState = 'ready'
      // the model in use works now: an earlier "download the speech model" / model or STT error is stale
      if (sttError !== pageError) sttError = ''
      setState({})
    },
    err => {
      if (stt !== local) return
      const missing = errText(err).includes('not downloaded')
      modelState = missing ? 'missing' : 'failed'
      sttError = missing
        ? `Download the speech model (tap ${langLabel(speech.model)} at the top)`
        : `Speech model failed: ${errText(err)} (tap to retry)`
      setState({})
    },
  )
}
startStt()

/** Redraws the phone status and the glasses header, keeping the header note. */
function refresh() {
  updateStatus()
  display.schedule()
}

/**
 * The speech settings changed the model or its language. A recording or a transcript in flight belongs to
 * the recognizer that is about to go: cancel it like leaving a room does (mic off, back to idle), so the
 * next tap starts a fresh recording instead of being ignored with the mic still on.
 */
function restartStt() {
  const cancelled = ptt.phase !== 'idle'
  if (cancelled) ptt.leave()
  startStt()
  setState({ note: cancelled ? 'recording cancelled: model changed' : '' })
}

function onTap() {
  if (!stt || !room) return
  if (modelState !== 'ready') {
    // loading; failed (try again on tap); or not downloaded yet (the phone has the Download button)
    if (modelState === 'failed') startStt()
    setState({ note: modelState === 'missing' ? 'download speech model on phone' : 'loading speech model…' })
    return
  }
  ptt.toggle(conn === 'ok')
}

// ---- glasses events ------------------------------------------------------------------------------

let cleanedUp = false
function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  bridge.audioControl(false)
  stt?.close()
  relay?.close()
  unsubscribe()
}

// Reads the event type out of one envelope.
//
// CLICK_EVENT is 0, and protobuf omits zero-value fields on the wire, so a
// single tap arrives as an envelope whose `eventType` is `undefined`. The
// default has to be resolved INSIDE the envelope check. Writing
// `event.sysEvent?.eventType ?? OsEventTypeList.CLICK_EVENT` instead would
// read CLICK on events that carry no `sysEvent` at all — and here that
// means every incoming audio frame would fire the tap handler.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

// Event routing, critical details:
//   • Taps/double-taps/lifecycle come through `event.sysEvent`.
//     Audio PCM frames come through `event.audioEvent` — separate branch.
//   • Double-tap → `shutDownPageContainer(1)` is a root-level check: it
//     must fire no matter which envelope the event arrives in, so users
//     can always exit the app. System exit confirmation dialog appears;
//     SYSTEM_EXIT_EVENT fires on confirm and we clean up there.
//   • Check DOUBLE_CLICK_EVENT before CLICK_EVENT.
const unsubscribe = bridge.onEvenHubEvent(event => {
  const pcm = event.audioEvent?.audioPcm
  if (pcm) stt?.sendPcm(pcm)

  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)

  if (sysType === OsEventTypeList.DOUBLE_CLICK_EVENT || textType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }

  if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) {
    onTap()
    return
  }

  // Lifecycle (handle-input skill): in the background the stop tap may never come, so a recording is
  // cancelled like leaving a room does (mic off, idle). A transcript already being made still goes out.
  if (sysType === OsEventTypeList.FOREGROUND_EXIT_EVENT) {
    if (ptt.phase === 'rec') {
      ptt.leave()
      setState({ note: 'recording cancelled' })
    }
    return
  }
  if (sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
    relay?.wake() // the link may have died while in the background: reconnect or check it now
    refresh()
    return
  }

  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    cleanup()
  }
})

window.addEventListener('beforeunload', cleanup)

// ---- phone settings ------------------------------------------------------------------------------

showSpeechButton(true)
mountSpeechSettings({ restart: restartStt, refresh })

// The Join button: the server address and the access key are checked first and kept in bridge storage on
// their own, so they survive Leave and are filled in at the next start even without a saved room.
function onJoin(code: string) {
  const server = getServer()
  const key = getKey()
  joinNotice = !checkRelayUrl(relayUrl(server))
    ? 'Invalid server address'
    : key && !KEY_RE.test(key)
      ? 'Access key: up to 64 letters, digits or . _ ~ -'
      : ''
  if (joinNotice) return updateStatus()
  void queued(() => bridge.setLocalStorage('server', server))
  void queued(() => bridge.setLocalStorage('relayKey', key))
  void joinRoom(code)
}

// Last, so a failing bridge call cannot leave the app without event handling (double-tap exit).
setRoomHandler(onJoin, () => void joinRoom(''))
try {
  const savedServer = (await queued(() => bridge.getLocalStorage('server'))) || ''
  if (!getServer()) setServer(savedServer) // unless the user is already typing one
  const savedKey = (await queued(() => bridge.getLocalStorage('relayKey'))) || ''
  if (!getKey()) setKey(savedKey)
  const savedRoom = (await queued(() => bridge.getLocalStorage('room'))) || ''
  if (room) {
    // joined by hand while storage was being read
  } else if (secretOk(savedRoom)) {
    void joinRoom(savedRoom, true)
  } else if (savedRoom) {
    void queued(() => bridge.setLocalStorage('room', '')) // a code from an older format: do not rejoin it
  }
} catch (err) {
  console.error('getLocalStorage failed:', err)
}
