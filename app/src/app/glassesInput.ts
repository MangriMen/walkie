// What the glasses' taps, menu and lifecycle events do in the app.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { Display } from '../glasses/display'
import { routeGlassesEvents } from '../glasses/events'
import { t, tr } from '../shared/i18n'
import type { Ptt } from '../speech/ptt'
import type { Recognizer } from './recognizer'
import type { Room } from './room'
import { limitNow, state } from './state'
import type { Status } from './status'

export interface GlassesInputDeps {
  bridge: EvenAppBridge
  status: Status
  display: Display
  ptt: Ptt
  recognizer: Recognizer
  room: Room
  /** The system closes the app. */
  exit(): void
}

/** Starts listening to the glasses; returns the function that stops it. */
export function listenToGlasses(d: GlassesInputDeps): () => void {
  const { status, display, ptt, recognizer, room } = d

  function tap() {
    display.follow() // a tap starts or stops talking: show the newest lines again
    if (!state.room) return
    if (!recognizer.client) return status.set({ note: t('pickOnPhone') })
    if (recognizer.modelState !== 'ready') {
      // loading; failed (try again on tap); or not downloaded yet (the phone has the Download button)
      if (recognizer.modelState === 'failed') recognizer.start()
      return status.set({ note: recognizer.modelState === 'missing' ? t('downloadOnPhone') : t('loadingModel') })
    }
    // A recording that could not be sent is not started: the limit is told before anything is said, not after
    if (ptt.phase === 'idle' && state.conn === 'ok' && limitNow()) return status.set({ note: tr(limitNow()) })
    ptt.toggle(state.conn === 'ok')
  }

  return routeGlassesEvents(d.bridge, {
    pcm: data => recognizer.client?.sendPcm(data),
    tap,
    live() {
      display.setHidden(false)
      display.follow()
    },
    toggleText: () => display.setHidden(!display.hidden()),
    cancelRecording() {
      ptt.cancel()
      status.set({ note: t('recCancelled') })
    },
    edge: dir => display.edge(dir),
    // In the background the stop tap may never come, so a recording is cancelled like leaving a room does (mic off,
    // idle). A transcript already being made still goes out.
    background() {
      if (ptt.phase !== 'rec') return
      ptt.leave()
      status.set({ note: t('recCancelled') })
    },
    foreground() {
      room.wake() // the link may have died while in the background: reconnect or check it now
      status.refresh()
    },
    exit: d.exit,
  })
}
