// The entry point: builds the parts and connects them, top to bottom: the store and the phone screen, the adapters (the
// bridge, the glasses page and display, the phone feed), the controllers in app/, then what follows the store and the
// glasses. No logic lives here; every part is created after the parts it needs.
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { followBattery, openPage } from '@/features/glasses'
import { listenToGlasses } from '@/app/glassesInput'
import { createMessages } from '@/features/messages'
import { createRecognizer } from '@/features/speech'
import { connectRedraw, followLanguage } from '@/app/redraw'
import { createRoom } from '@/features/room'
import { photoScans } from '@/features/room'
import { createSpeechSettings, loadSpeechChoice } from '@/features/speech'
import { createTalk } from '@/features/speech'
import { createDisplay } from '@/features/glasses'
import { glassesMenu } from '@/features/glasses'
import { getAlertPref } from '@/features/glasses'
import { installLog } from '@/shared/log'
import { createTeardown } from '@/shared/utils'
import { initialState } from '@/features/status'
import { glassesHeader } from '@/features/status'
import { createStore } from '@/features/status'
import { mountUi } from '@/app/ui'

installLog(__APP_VERSION__)

// --- the store and the phone screen (it follows the store; its buttons act once the controllers exist, below) ---

const store = createStore(initialState())
const ui = mountUi(document.querySelector<HTMLElement>('#app')!, { store })

// --- the speech model: it takes seconds to load, so it starts now, while the bridge connects ---

const choice = loadSpeechChoice()
const recognizer = createRecognizer({ store, choice })
const teardown = createTeardown()

// --- adapters ---

const bridge = await waitForEvenAppBridge()
const menuLang = await openPage(bridge, store)
const messages = createMessages({ myUid: () => store.get().myUid, show: ui.showFeed })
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
  view: { fill: ui.fillForm, putBack: ui.putBack }, // the screen follows store.room by itself
})
// The one link back: transcripts go to the room, which needs the push-to-talk above, so it is handed in now.
talk.sendTo(room)
const speech = createSpeechSettings({ choice, restart: talk.restartRecognizer, view: ui.speech })

// --- what follows the store, the language and the glasses ---

connectRedraw(store, { glasses: () => display.schedule() })
followLanguage({ menu: () => void display.relabel(glassesMenu()) }, menuLang)
const stopBattery = followBattery(bridge, store)
const stopListening = listenToGlasses({ bridge, store, display, ptt: talk.ptt, recognizer, room, exit: teardown.run })
teardown.add(() => bridge.audioControl(false), stopBattery, recognizer.close, room.close, stopListening)
window.addEventListener('beforeunload', teardown.run)

// --- the phone's buttons, last: they act on everything above ---

ui.connect({
  join: (code, form) => void room.submit(code, form),
  leave: room.leave,
  say: text => room.say(text, true), // typing instead of talking; offline: false, the text stays in the field
  scan: photoScans(bridge),
  speech, // the speech model sheet
})

void room.restore()
