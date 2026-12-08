// The entry point: builds the parts and connects them, top to bottom: the store, the adapters (the bridge, the glasses
// page and display, the phone feed), the controllers in app/, then what follows the store and the glasses. No logic
// lives here; every part is created after the parts it needs.
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { followBattery, openPage } from './app/glassesDevice'
import { listenToGlasses } from './app/glassesInput'
import { createMessages } from './app/messages'
import { createRecognizer } from './app/recognizer'
import { connectRedraw, followLanguage } from './app/redraw'
import { createRoom } from './app/room'
import { photoScans } from './app/roomForm'
import { createSpeechSettings, loadSpeechChoice } from './app/speechSettings'
import { createTalk } from './app/talk'
import { createDisplay } from './glasses/display'
import { glassesMenu } from './glasses/events'
import { getAlertPref } from './shared/alert'
import { installLog } from './shared/log'
import { createTeardown } from './shared/teardown'
import { initialState } from './state/model'
import { glassesHeader } from './state/status'
import { createStore } from './state/store'
import {
  drawStatus,
  fillJoinForm,
  mountUi,
  restoreTyped,
  setRoomHandler,
  setRoomView,
  setSayHandler,
  setScanHandlers,
} from './ui'

installLog(__APP_VERSION__)
mountUi()

// --- the store, and the speech model: it takes seconds to load, so it starts now, while the bridge connects ---

const store = createStore(initialState())
const choice = loadSpeechChoice()
const recognizer = createRecognizer({ store, choice })
const teardown = createTeardown()

// --- adapters ---

const bridge = await waitForEvenAppBridge()
const menuLang = await openPage(bridge, store)
const messages = createMessages(() => store.get().myUid)
const display = createDisplay(bridge, view => glassesHeader(store.get(), Date.now(), view), messages, {
  mine: m => m.uid === store.get().myUid,
  alert: getAlertPref,
})

// --- controllers ---

const talk = createTalk({ store, recognizer, mic: on => bridge.audioControl(on) })
const room = createRoom({
  bridge,
  store,
  messages,
  ptt: talk.ptt, // the room stops the push-to-talk when it closes
  display,
  view: { show: setRoomView, fill: fillJoinForm, putBack: restoreTyped },
})
// The one link back: transcripts go to the room, which needs the push-to-talk above, so it is handed in now.
talk.sendTo(room)
createSpeechSettings({ choice, restart: talk.restartRecognizer })

// --- what follows the store, the language and the glasses ---

connectRedraw(store, { phone: drawStatus, glasses: () => display.schedule() })
followLanguage({ feed: messages.render, menu: () => void display.relabel(glassesMenu()) }, menuLang)
const stopBattery = followBattery(bridge, store)
const stopListening = listenToGlasses({ bridge, store, display, ptt: talk.ptt, recognizer, room, exit: teardown.run })
teardown.add(() => bridge.audioControl(false), stopBattery, recognizer.close, room.close, stopListening)
window.addEventListener('beforeunload', teardown.run)

// --- the phone's forms, last: they act on everything above ---

setRoomHandler((code, form) => void room.submit(code, form), room.leave)
const scans = photoScans(bridge)
setScanHandlers(scans.camera, scans.album)
setSayHandler(text => room.say(text, true)) // typing instead of talking; offline: false, the text stays in the field
void room.restore()
