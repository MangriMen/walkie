import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  RebuildPageContainer,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import { startSttStream, type SttClient } from './asr/stt'
import { startLocalStt } from './asr/localStt'
import { startRelay, type RelayMsg } from './relay'
import { BUILTIN, allModels, findModel, addCustom, langLabel, isInstalled, downloadModel, removeModel, searchRepos, resolveRepo } from './asr/modelStore'
import { mountUi, setStatus, setNotice, setRoomHandler, setRoomView, setFeed as renderFeed, setSpeech, setSpeechHandler } from './ui'

mountUi()

// Whisper server (server/), reached through the Vite dev proxy at /stt.
// Override with VITE_STT_URL in .env.local when using a real server.
const STT_URL = (import.meta.env.VITE_STT_URL as string) || `ws://${location.host}/stt`
const RELAY_URL = (import.meta.env.VITE_RELAY_URL as string) || `ws://${location.host}/relay`
// On-phone recognition (sherpa-onnx WASM) is the default; VITE_STT_LOCAL=0 falls back to the Whisper server.
const STT_LOCAL = import.meta.env.VITE_STT_LOCAL !== '0'
const STT_LANG = (import.meta.env.VITE_STT_LANG as string) || 'ru'

// Start loading the speech model now: the BLE round-trips below take seconds and do not depend on it.
// The callbacks are hoisted declarations; they only run after recognition starts, long after `bridge` exists.
// The chosen speech model is a per-device preference (page localStorage: the origin is stable in the QR/LAN modes).
let active = BUILTIN[0]
try {
  active = findModel(localStorage.getItem('model')) ?? active
} catch {}
let earlyLocal = STT_LOCAL ? startLocalStt(active, t => onText(t), e => onError(e)) : null

const bridge = await waitForEvenAppBridge()

// UI state, declared up front: updateStatus() may run before the rest of the module has initialised.
let conn = '' // '' = no room, 'connecting', 'ok', or an error text
let phase: 'idle' | 'rec' | 'stt' = 'idle'
let note = ''
let sttError = '' // sticky until the next recording
let room = ''
let model: 'loading' | 'ready' | 'failed' | 'missing' = STT_LOCAL ? 'loading' : 'ready' // on-phone speech model
let sttWatchdog: number | undefined

const transcript = new TextContainerProperty({
  xPosition: 0,
  yPosition: 0,
  width: 576,
  height: 288,
  borderWidth: 0,
  borderColor: 5,
  paddingLength: 4,
  containerID: 1,
  containerName: 'transcript',
  content: 'Enter room code on phone',
  isEventCapture: 1,
})

const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [transcript] }),
)
if (created !== 0) {
  // The startup page can only be created once per app session; after a page reload (dev server HMR,
  // WebView restart) the host still holds it and rejects a second create. Rebuild instead.
  console.warn(`createStartUpPageContainer returned ${created}, rebuilding`)
  const ok = await bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum: 1, textObject: [transcript] }))
  if (!ok) {
    sttError = `Cannot create glasses page (create=${created}, rebuild failed)`
    updateStatus()
  }
}

// Glasses show a header line plus the newest messages that fit ~ROWS rows.
const ROWS = 8
const COLS = 40 // rough chars per row at the default font
const feed: RelayMsg[] = []

// All bridge calls go through one queue: concurrent render + storage calls can crash the BLE link.
let bridgeChain: Promise<unknown> = Promise.resolve()
// A call that hangs (flaky BLE hop, up to ~30 s) must not block everything behind it, hence the cap.
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = bridgeChain.then(() => {
    let t: number
    const timeout = new Promise<never>((_, rej) => (t = window.setTimeout(() => rej(new Error('bridge call timed out')), 8000)))
    return Promise.race([fn(), timeout]).finally(() => clearTimeout(t))
  })
  bridgeChain = run.catch(err => console.error('bridge call failed:', err))
  return run
}
let lastRender = ''
let renderTimer: number | null = null

// Header is derived from state, so reconnects cannot overwrite "listening…".

function header(): string {
  if (!room) return 'Enter room code on phone'
  if (phase === 'rec') return `#${room} listening… (tap to send)`
  if (phase === 'stt') return `#${room} transcribing…`
  if (conn === 'ok') return `#${room} ${langLabel(active)} · ${note || 'tap to talk'}`
  return `#${room} ${conn === 'connecting' ? 'connecting…' : conn}`
}

function render(): string {
  const lines: string[] = []
  let rows = 1
  for (let i = feed.length - 1; i >= 0; i--) {
    const name = feed[i].name.replace(/\s+/g, ' ').slice(0, 10)
    const text = feed[i].text.slice(-COLS * 3) // keep the tail of very long messages
    const line = `${name}: ${text}`
    const n = Math.ceil(line.length / COLS)
    if (rows + n > ROWS) break
    lines.unshift(line)
    rows += n
  }
  return [header(), ...lines].join('\n')
}

function scheduleGlassesRender() {
  if (renderTimer !== null) return
  renderTimer = window.setTimeout(async () => {
    renderTimer = null
    const content = render()
    if (content === lastRender) return
    lastRender = content
    await queued(() =>
      bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: 1, containerName: 'transcript', content })),
    )
  }, 120) // debounce display writes — BLE render queue is slow
}


function updateStatus() {
  if (!room) return setNotice(sttError)
  if (phase === 'rec') setStatus('listening', 'Recording…')
  else if (phase === 'stt') setStatus('connecting', 'Transcribing…')
  else if (sttError) setStatus('error', sttError)
  else if (conn === 'ok') setStatus('paused', 'Connected')
  else if (conn === 'connecting') setStatus('connecting', 'Connecting…')
  else setStatus('error', conn || 'Reconnecting…')
}

function setState(patch: { conn?: string; phase?: typeof phase; note?: string }) {
  conn = patch.conn ?? conn
  phase = patch.phase ?? phase
  note = patch.note ?? ''
  updateStatus()
  scheduleGlassesRender()
}

// Relay: room code is typed on the phone (glasses have no keyboard) and kept in bridge storage.
let relay = null as ReturnType<typeof startRelay> | null
let myUid = -1
// Redraw the phone feed at most once per frame: a reconnect delivers up to 100 messages in a burst.
let feedFrame = 0
function setFeed(_?: RelayMsg[]) {
  if (feedFrame) return
  feedFrame = requestAnimationFrame(() => {
    feedFrame = 0
    renderFeed(feed, myUid)
  })
}
let joinGen = 0 // a newer joinRoom call cancels an older one that is still awaiting storage

async function joinRoom(code: string) {
  const gen = ++joinGen
  if (phase === 'rec') {
    // Leaving or switching rooms mid-recording: stop the mic and drop the transcript.
    bridge.audioControl(false)
    stt?.cancel()
    phase = 'idle'
  }
  relay?.close()
  relay = null
  feed.length = 0
  room = code
  setRoomView(code)
  setFeed(feed)
  if (!code) {
    void queued(() => bridge.setLocalStorage('room', ''))
    setState({ conn: '', phase: 'idle' })
    return
  }
  setState({ conn: 'connecting', phase: 'idle' })
  let uid = 0
  let name = ''
  try {
    const user = await queued(() => bridge.getUserInfo())
    uid = user.uid
    name = user.name
    void queued(() => bridge.setLocalStorage('room', code))
  } catch (err) {
    console.error('bridge storage/user failed:', err)
  }
  myUid = uid // also when getUserInfo failed: our own messages must still be recognised as ours
  if (gen !== joinGen) return
  const mine = startRelay({
    url: RELAY_URL,
    room: code,
    uid,
    name: name || `u${uid}`,
    onReset() {
      if (gen !== joinGen) return
      feed.length = 0
      setFeed(feed)
    },
    onMsg(m) {
      if (gen !== joinGen) return
      feed.push(m)
      if (feed.length > 100) feed.shift()
      setFeed(feed)
      scheduleGlassesRender()
    },
    onState(ok, err) {
      if (gen !== joinGen) return
      setState({ conn: ok ? 'ok' : err ?? 'offline, retrying…' })
    },
  })
  relay = mine
}

let stt: SttClient | null = null
function onText(raw: string) {
  const text = raw.trim()
  // sendRelay was captured when recording stopped: switching rooms meanwhile must not redirect the text
  const sent = text ? sendRelay?.say(text) : false
  // A late answer (after the watchdog gave up) is still sent, but must not disturb a newer recording.
  if (phase !== 'stt') return
  clearTimeout(sttWatchdog)
  setState({ phase: 'idle', note: !text ? '(nothing heard)' : sent ? '' : 'offline, not sent' })
}
function errText(err: unknown) {
  return err instanceof Error ? err.message : String(err)
}
function onError(err: unknown) {
  clearTimeout(sttWatchdog)
  if (phase === 'rec') bridge.audioControl(false)
  sttError = `STT error: ${errText(err)}`
  setState({ phase: 'idle' })
  console.error('STT error:', err)
}
function startStt() {
  stt?.close()
  if (!STT_LOCAL) {
    stt = startSttStream(STT_URL, STT_LANG, onText, onError)
    return
  }
  model = 'loading'
  const local = earlyLocal ?? startLocalStt(active, onText, onError)
  earlyLocal = null
  stt = local
  local.ready.then(
    () => {
      if (stt !== local) return
      model = 'ready'
      setState({})
    },
    err => {
      if (stt !== local) return
      const missing = errText(err).includes('not downloaded')
      model = missing ? 'missing' : 'failed'
      sttError = missing
        ? `Download the speech model (tap ${langLabel(active)} at the top)`
        : `Speech model failed: ${errText(err)} (tap to retry)`
      setState({})
    },
  )
}
startStt()

let sendRelay: ReturnType<typeof startRelay> | null = null

// Push-to-talk: tap starts recording, next tap stops it and sends the audio
// to the recognizer (on the phone, or the Whisper server); the text comes back through onText.
function toggleMic() {
  if (!stt || !room) return
  if (model !== 'ready') {
    // loading; failed (try again on tap); or not downloaded yet (the phone has the Download button)
    if (model === 'failed') startStt()
    setState({ note: model === 'missing' ? 'download speech model on phone' : 'loading speech model…' })
    return
  }
  if (phase === 'stt') return // header says "transcribing…"; one utterance at a time
  const starting = phase !== 'rec'
  if (starting && conn !== 'ok') return // header says offline; do not record what cannot be sent
  bridge.audioControl(starting)
  if (starting) {
    sttError = ''
    clearTimeout(sttWatchdog)
    stt.begin()
    setState({ phase: 'rec' })
  } else {
    // the last audio frames are still in flight over BLE: give them a moment before closing the utterance
    window.setTimeout(() => stt?.end(), 250)
    sendRelay = relay
    setState({ phase: 'stt' })
    // Safety net: if the recognizer never answers, unblock the next tap.
    sttWatchdog = window.setTimeout(() => {
      if (phase === 'stt') setState({ phase: 'idle', note: 'no answer, try again' })
    }, 20000)
  }
}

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
// read CLICK on events that carry no `sysEvent` at all — and in this template
// that means every incoming audio frame would fire the tap handler.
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
    toggleMic()
    return
  }

  if (sysType === OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    cleanup()
  }
})

window.addEventListener('beforeunload', cleanup)

// Speech settings on the phone: pick a model, download it from the host.
const installed = new Set<string>()
const progress = new Map<string, number>()
let speechNote = ''
function showSpeech() {
  setSpeech(
    allModels().map(m => ({ ...m, installed: installed.has(m.id), progress: progress.get(m.id) ?? null })),
    active.id,
    speechNote,
  )
}
document.querySelector<HTMLElement>('#speechBtn')!.hidden = !STT_LOCAL
if (STT_LOCAL) {
  setSpeechHandler({
    select(id) {
      active = findModel(id) ?? active
      try {
        localStorage.setItem('model', active.id)
      } catch {}
      speechNote = ''
      showSpeech()
      startStt()
      setState({})
    },
    async search(q) {
      const known = new Set(allModels().map(m => m.repo))
      return (await searchRepos(q)).map(repo => ({ repo, added: known.has(repo) }))
    },
    async add(repo) {
      const found = await resolveRepo(repo)
      addCustom(found.info)
      showSpeech()
    },
    async remove(id) {
      const m = findModel(id)
      if (!m) return
      try {
        await removeModel(m)
        installed.delete(id)
        speechNote = ''
        if (id === active.id) startStt() // reports "model not downloaded" until it is fetched again
      } catch (err) {
        speechNote = `Delete failed: ${errText(err)}`
      }
      showSpeech()
      setState({})
    },
    async download(id) {
      const m = findModel(id)
      if (!m || progress.has(id)) return
      speechNote = ''
      progress.set(id, 0)
      showSpeech()
      try {
        await downloadModel(m, f => (progress.set(id, f), showSpeech()))
        installed.add(id)
        sttError = ''
        if (m.id === active.id) startStt()
      } catch (err) {
        speechNote = `Download failed: ${errText(err)}`
      }
      progress.delete(id)
      showSpeech()
      setState({})
    },
  })
  Promise.all(allModels().map(async m => ((await isInstalled(m.id)) && installed.add(m.id)))).then(showSpeech, showSpeech)
}

// Last, so a failing bridge call cannot leave the app without event handling (double-tap exit).
setRoomHandler(code => void joinRoom(code), () => void joinRoom(''))
try {
  const savedRoom = await queued(() => bridge.getLocalStorage('room'))
  if (savedRoom) {
    void joinRoom(savedRoom)
  }
} catch (err) {
  console.error('getLocalStorage failed:', err)
}
