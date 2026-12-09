// The start of the app as named steps, each one after the parts it needs: the store and the phone screen, the speech
// model (it takes seconds to load, so it starts before the bridge connects), the device (bridge and glasses page), the
// features, what follows the store and the glasses, and last the phone's buttons and the saved room. No logic of its
// own: every rule lives in the feature it belongs to.
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'

import { listenToGlasses } from '@/app/glassesInput'
import { connectRedraw, followLanguage } from '@/app/redraw'
import { mountUi } from '@/app/ui'
import {
  followBattery,
  openPage,
  createDisplay,
  glassesMenu,
  getAlertPref,
} from '@/features/glasses'
import { createMessages } from '@/features/messages'
import { createRoom, photoScans } from '@/features/room'
import {
  createRecognizer,
  createSpeechSettings,
  loadSpeechChoice,
  createTalk,
} from '@/features/speech'
import { initialState, glassesHeader, createStore } from '@/features/status'
import { createTeardown } from '@/shared/utils'

/** The store, the phone screen (it follows the store; its buttons act only after `start`) and the speech model. */
export function createCore(root: HTMLElement) {
  const store = createStore(initialState())
  const ui = mountUi(root, { store })
  const choice = loadSpeechChoice()
  const recognizer = createRecognizer({ store, choice })

  return { store, ui, choice, recognizer, teardown: createTeardown() }
}

export type Core = ReturnType<typeof createCore>

/** The bridge to the phone app and the glasses page built on it. */
export async function connectDevice(core: Core) {
  const bridge = await waitForEvenAppBridge()
  const menuLang = await openPage(bridge, core.store)

  return { bridge, menuLang }
}

export type Device = Awaited<ReturnType<typeof connectDevice>>

/** The feed, the glasses display and the walkie-talkie: the features and the room that ties them. */
export function createFeatures(core: Core, { bridge }: Device) {
  const { store, ui, choice, recognizer } = core
  const messages = createMessages({ myUid: () => store.get().myUid, show: ui.showFeed })
  const display = createDisplay(
    bridge,
    view => glassesHeader(store.get(), Date.now(), view),
    messages,
    { mine: m => m.uid === store.get().myUid, alert: getAlertPref },
  )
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

  return { display, talk, room, speech }
}

export type Features = ReturnType<typeof createFeatures>

/** What follows the store, the language, the battery and the glasses' input; what stops when the page goes away. */
export function follow(core: Core, device: Device, features: Features) {
  const { bridge, menuLang } = device
  const { display, talk, room } = features

  connectRedraw(core.store, { glasses: () => display.schedule() })
  followLanguage({ menu: () => display.relabel(glassesMenu()) }, menuLang)

  const stopBattery = followBattery(bridge, core.store)
  const stopListening = listenToGlasses({
    bridge,
    store: core.store,
    display,
    ptt: talk.ptt,
    recognizer: core.recognizer,
    room,
    exit: core.teardown.run,
  })

  core.teardown.add(
    () => bridge.audioControl(false),
    stopBattery,
    core.recognizer.close,
    room.close,
    stopListening,
  )

  window.addEventListener('beforeunload', core.teardown.run)
}

/** The phone's buttons, last: they act on everything above. Then the saved room, if there is one. */
export function start(core: Core, device: Device, { room, speech }: Features) {
  core.ui.connect({
    join: (code, form) => void room.submit(code, form),
    leave: room.leave,
    say: text => room.say(text, true), // typing instead of talking; offline: false, the text stays in the field
    scan: photoScans(device.bridge),
    speech, // the speech model sheet
  })

  void room.restore()
}

export async function bootstrap(root: HTMLElement) {
  const core = createCore(root)
  const device = await connectDevice(core)
  const features = createFeatures(core, device)

  follow(core, device, features)
  start(core, device, features)
}
