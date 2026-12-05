import { waitForEvenAppBridge, OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { startSttStream, type SttClient } from './asr/stt'
import { startLocalStt } from './asr/localStt'
import { langLabel } from './asr/modelStore'
import { relayUrl, startRelay, type RelayClient, type RelayMsg } from './relay'
import { createPtt } from './ptt'
import { queued, createPage, createDisplay } from './glasses'
import { speech, mountSpeechSettings } from './speechSettings'
import { getServer, setServer, mountUi, setStatus, setNotice, setRoomHandler, setRoomView, setFeed, showSpeechButton } from './ui'
import { errText } from './util'

mountUi()

// On-phone recognition (sherpa-onnx WASM) is the default; VITE_STT_LOCAL=0 falls back to the Whisper server
// (server/), reached through the Vite dev proxy at /stt unless VITE_STT_URL points at a real one.
const STT_LOCAL = import.meta.env.VITE_STT_LOCAL !== '0'
const STT_URL = import.meta.env.VITE_STT_URL || `ws://${location.host}/stt`
const STT_LANG = import.meta.env.VITE_STT_LANG || 'ru'

// Start loading the speech model now: the BLE round-trips below take seconds and do not depend on it.
// The callbacks are hoisted declarations; they only run after recognition starts, long after `bridge` exists.
let earlyLocal = STT_LOCAL ? startLocalStt(speech.model, speech.whisperLang, t => onText(t), e => onError(e)) : null

const bridge = await waitForEvenAppBridge()

// UI state, declared up front: updateStatus() may run before the rest of the module has initialised.
let conn = '' // '' = no room, 'connecting', 'ok', or an error text
let note = '' // short hint in the glasses header, cleared by the next state change
let sttError = '' // sticky until the next recording
let room = ''
let modelState: 'loading' | 'ready' | 'failed' | 'missing' = STT_LOCAL ? 'loading' : 'ready' // on-phone speech model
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

const NO_ROOM = 'Enter room code on phone'

const pageError = await createPage(bridge, NO_ROOM)
if (pageError) {
  sttError = pageError
  updateStatus()
}

const feed: RelayMsg[] = []

// The header is derived from state, so reconnects cannot overwrite "listening…".
function header(): string {
  if (!room) return NO_ROOM
  if (ptt.phase === 'rec') return `#${room} listening… (tap to send)`
  if (ptt.phase === 'stt') return `#${room} transcribing…`
  if (conn === 'ok') return `#${room} ${langLabel(speech.model)} · ${note || 'tap to talk'}`
  return `#${room} ${conn === 'connecting' ? 'connecting…' : conn}`
}
const display = createDisplay(bridge, header, feed)

// ---- phone status line ---------------------------------------------------------------------------

function updateStatus() {
  if (!room) return setNotice(sttError)
  if (ptt.phase === 'rec') setStatus('listening', 'Recording…')
  else if (ptt.phase === 'stt') setStatus('connecting', 'Transcribing…')
  else if (sttError) setStatus('error', sttError)
  else if (conn === 'ok') setStatus('paused', 'Connected')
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

async function joinRoom(code: string, server = getServer()) {
  const gen = ++joinGen
  ptt.leave() // leaving or switching rooms mid-recording: stop the mic and drop the transcript
  relay?.close()
  relay = null
  feed.length = 0
  room = code
  setRoomView(code)
  scheduleFeedRender()
  if (!code) {
    void queued(() => bridge.setLocalStorage('room', ''))
    setState({ conn: '' })
    return
  }
  setState({ conn: 'connecting' })
  let uid = 0
  let name = ''
  try {
    const user = await queued(() => bridge.getUserInfo())
    uid = user.uid
    name = user.name
    void queued(() => bridge.setLocalStorage('room', code))
    void queued(() => bridge.setLocalStorage('server', server))
  } catch (err) {
    console.error('bridge storage/user failed:', err)
  }
  myUid = uid // also when getUserInfo failed: our own messages must still be recognised as ours
  if (gen !== joinGen) return
  relay = startRelay({
    url: relayUrl(server),
    room: code,
    uid,
    name: name || `u${uid}`,
    onReset() {
      if (gen !== joinGen) return
      feed.length = 0
      scheduleFeedRender()
    },
    onMsg(m) {
      if (gen !== joinGen) return
      feed.push(m)
      if (feed.length > 100) feed.shift()
      scheduleFeedRender()
      display.schedule()
    },
    onState(ok, err) {
      if (gen !== joinGen) return
      setState({ conn: ok ? 'ok' : err ?? 'offline, retrying…' })
    },
  })
}

// ---- speech recognition --------------------------------------------------------------------------

function onText(text: string) {
  ptt.onText(text)
}
function onError(err: unknown) {
  ptt.fail()
  sttError = `STT error: ${errText(err)}`
  setState({})
  console.error('STT error:', err)
}
function startStt() {
  stt?.close()
  if (!STT_LOCAL) {
    stt = startSttStream(STT_URL, STT_LANG, onText, onError)
    return
  }
  modelState = 'loading'
  const local = earlyLocal ?? startLocalStt(speech.model, speech.whisperLang, onText, onError)
  earlyLocal = null
  stt = local
  local.ready.then(
    () => {
      if (stt !== local) return
      modelState = 'ready'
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

  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    cleanup()
  }
})

window.addEventListener('beforeunload', cleanup)

// ---- phone settings ------------------------------------------------------------------------------

showSpeechButton(STT_LOCAL)
if (STT_LOCAL) {
  mountSpeechSettings({
    restart: startStt,
    refresh: () => setState({}),
    downloaded: () => (sttError = ''),
  })
}

// Last, so a failing bridge call cannot leave the app without event handling (double-tap exit).
setRoomHandler(code => void joinRoom(code), () => void joinRoom(''))
try {
  const savedRoom = await queued(() => bridge.getLocalStorage('room'))
  if (savedRoom) {
    const savedServer = (await queued(() => bridge.getLocalStorage('server'))) || ''
    setServer(savedServer)
    void joinRoom(savedRoom, savedServer)
  }
} catch (err) {
  console.error('getLocalStorage failed:', err)
}
