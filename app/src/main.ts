// The entry point: builds the parts (see app/) and connects them. Nothing else lives here.
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { installLog } from './shared/log'
import { createMessages } from './app/messages'
import { listenToGlasses } from './app/glassesInput'
import { createRecognizer } from './app/recognizer'
import { createRoom } from './app/room'
import { pageError, state } from './app/state'
import { createStatus } from './app/status'
import { createDisplay } from './glasses/display'
import { glassesMenu } from './glasses/events'
import { createPage } from './glasses/page'
import { lang, onI18n, t } from './shared/i18n'
import { getAlertPref } from './shared/alert'
import { createPtt } from './speech/ptt'
import { mountSpeechSettings } from './app/speechSettings'
import { scanPhoto } from './room/scan'
import { mountUi, setRoomHandler, setSayHandler, setScanHandlers } from './ui'

installLog(__APP_VERSION__)
mountUi()

// The parts refer to each other (the status to the push-to-talk and the display, the push-to-talk to the room and the
// recognizer) only inside functions that run later, so the order of creation below is free of cycles.
const status = createStatus({ phase: () => ptt.phase, redrawGlasses: () => display?.schedule() })
const recognizer = createRecognizer({ status, ptt: () => ptt }) // starts loading the speech model now, while the bridge connects
let menuLang = lang() // the language the glasses menu is built in: read before any await, a change meanwhile must still be seen

const bridge = await waitForEvenAppBridge()

/** The glasses' battery: read now and whenever the glasses report it (0-100; undefined = not told). */
function takeBattery(s?: { batteryLevel?: number; isCharging?: boolean } | null) {
  const level = s?.batteryLevel
  if (typeof level !== 'number' || !Number.isFinite(level)) return
  state.battery = Math.max(0, Math.min(100, Math.round(level)))
  state.charging = s?.isCharging === true
  status.refresh()
}
const messages = createMessages()
const ptt = createPtt({
  mic: on => bridge.audioControl(on),
  recognizer: () => recognizer.client,
  outbox: () => room,
  changed(phase, hint) {
    if (phase === 'rec') state.error = '' // a new recording clears the last error
    status.set({ note: hint })
  },
})
if (!(await createPage(bridge, t('noRoom'), glassesMenu()))) {
  state.error = pageError
  status.update()
}
const display = createDisplay(bridge, status.header, messages.list, status.corner, {
  mine: m => m.uid === state.myUid,
  alert: getAlertPref,
})
const room = createRoom({ bridge, status, messages, ptt, display })

// Only now: a battery report redraws the header, and `display` must exist (before, it was a ReferenceError)
void bridge.getDeviceInfo().then(
  info => takeBattery(info?.status),
  () => {},
)
const stopBattery = bridge.onDeviceStatusChanged(takeBattery)
recognizer.ready()
recognizer.start()

let closed = false
function shutdown() {
  if (closed) return
  closed = true
  bridge.audioControl(false)
  stopBattery()
  recognizer.close()
  room.close()
  stopListening()
}
const stopListening = listenToGlasses({ bridge, status, display, ptt, recognizer, room, exit: shutdown })
window.addEventListener('beforeunload', shutdown)

mountSpeechSettings({ restart: recognizer.restart, refresh: status.refresh })

// The language or the clock changed: everything already drawn is drawn again.
onI18n(() => {
  status.refresh()
  messages.render()
  if (lang() === menuLang) return // the clock changed, not the language
  menuLang = lang()
  void display.relabel(glassesMenu()) // the menu labels are fixed when the page is built
})

// Last: nothing above can reject any more (createPage catches), but handlers set late is the safe order.
setRoomHandler(room.submit, () => void room.join(''))
setScanHandlers(
  async () => {
    const photo = await bridge.captureImageFromCamera()
    return photo ? scanPhoto(photo.mimeType, photo.base64) : undefined
  },
  async () => {
    const photo = await bridge.pickImageFromAlbum() // a screenshot of the QR code sent by a friend
    return photo ? scanPhoto(photo.mimeType, photo.base64) : undefined
  },
)
setSayHandler(text => room.say(text, true)) // typing instead of talking; offline: false, the text stays in the field
void room.restore()
