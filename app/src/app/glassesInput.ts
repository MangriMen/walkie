// What the glasses' taps, menu and lifecycle events do in the app.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { Display } from '@/features/glasses'
import { routeGlassesEvents } from '@/features/glasses'
import { type Key, t, tr } from '@/shared/i18n'
import type { Ptt } from '@/features/speech'
import { type AppStore, limitNow, noteOf } from '@/features/status'
import type { ModelState, Recognizer } from '@/features/speech'
import type { Room } from '@/features/room'

export interface GlassesInputDeps {
  bridge: EvenAppBridge
  store: AppStore
  display: Display
  ptt: Ptt
  recognizer: Recognizer
  room: Room
  /** The system closes the app. */
  exit(): void
}

/** What a tap says in the header while the speech model cannot record. */
const NOT_READY: Record<Exclude<ModelState, 'ready'>, Key> = {
  unchosen: 'pickOnPhone',
  loading: 'loadingModel',
  failed: 'loadingModel', // tried again on the tap
  missing: 'downloadOnPhone', // the phone has the Download button
}

/** Starts listening to the glasses; returns the function that stops it. */
export function listenToGlasses(d: GlassesInputDeps): () => void {
  const { store, display, ptt, recognizer, room } = d

  /** A hint in the glasses header. */
  function hint(text: string) {
    store.set({ note: noteOf(text) })
  }

  function tap() {
    display.follow() // a tap starts or stops talking: show the newest lines again
    const s = store.get()

    if (!s.room) {
      return
    }

    const model = recognizer.modelState

    if (model !== 'ready') {
      return modelNotReady(model)
    }

    // A recording that could not be sent is not started: the limit is told before anything is said, not after
    const online = s.conn.kind === 'ok'
    const limit = limitNow(s)

    if (ptt.phase === 'idle' && online && limit) {
      return hint(tr(limit))
    }

    ptt.toggle(online)
  }

  function modelNotReady(model: Exclude<ModelState, 'ready'>) {
    if (model === 'failed') {
      recognizer.start()
    }

    hint(t(NOT_READY[model]))
  }

  /** Menu: back to the newest messages. */
  function live() {
    display.setHidden(false)
    display.follow()
  }

  /**
   * In the background the stop tap may never come, so a recording is cancelled like leaving a room does (mic off,
   * idle). A transcript already being made still goes out.
   */
  function background() {
    store.set({ foreground: false })

    if (ptt.phase !== 'rec') {
      return
    }

    ptt.leave()
    hint(t('recCancelled'))
  }

  function foreground() {
    room.wake() // the link may have died while in the background: reconnect or check it now
    store.set({ foreground: true }) // the clock moved on meanwhile (the daily limit ends with the UTC day): redrawn
  }

  return routeGlassesEvents(d.bridge, {
    pcm: data => recognizer.client?.sendPcm(data),
    tap,
    live,
    toggleText: () => display.setHidden(!display.hidden()),
    cancelRecording: () => ptt.cancel(), // ptt says "recording cancelled" itself, and nothing when there was nothing to cancel
    edge: dir => display.edge(dir),
    background,
    foreground,
    exit: d.exit,
  })
}
