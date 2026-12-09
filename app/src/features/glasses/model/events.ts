// What the glasses report (taps, the menu, swipes at the edge of the text, the lifecycle, the mic) routed to the app.
import { type EvenAppBridge, type EvenHubEvent, OsEventTypeList } from '@evenrealities/even_hub_sdk'

import { t } from '@/shared/i18n'

// --- types ---

/** What the app does for each thing the glasses report. */
interface GlassesActions {
  /** A microphone frame (16 kHz, 16-bit PCM). */
  pcm(data: Uint8Array): void
  tap(): void
  /** Menu: back to the newest messages. */
  live(): void
  /** Menu: drop the recording. */
  cancelRecording(): void
  /** Menu or long press: hide the text (the header stays and counts new messages) or show it again. */
  toggleText(): void
  /** The reader hit the end of the text: `older` = down the rows (newest first), `newer` = up. */
  edge(dir: 'older' | 'newer'): void
  background(): void
  foreground(): void
  /** The app is being closed by the system. */
  exit(): void
}

// --- constants ---

const MENU_LIVE = 1
const MENU_CANCEL = 2
const MENU_HIDE = 3

/** The argument of shutDownPageContainer that raises the system's exit confirmation (0 exits at once). */
const EXIT_WITH_CONFIRM = 1

/** The glasses menu (tap, then long press), labelled in the current language. */
export const glassesMenu = () => [
  { id: MENU_LIVE, name: t('menuLive') },
  { id: MENU_CANCEL, name: t('menuCancel') },
  { id: MENU_HIDE, name: t('menuHide') },
]

/** What each menu item does. */
const MENU_ACTIONS = new Map<number | undefined, (a: GlassesActions) => void>([
  [MENU_LIVE, a => a.live()],
  [MENU_CANCEL, a => a.cancelRecording()],
  [MENU_HIDE, a => a.toggleText()],
])

// --- routing ---

/**
 * Routes the glasses' events to `a`; returns the unsubscribe function. Critical details:
 *   • Taps/double-taps/lifecycle come through `event.sysEvent`.
 *     Audio PCM frames come through `event.audioEvent` — separate branch.
 *   • Double-tap → `shutDownPageContainer(1)` is a root-level check: it
 *     must fire no matter which envelope the event arrives in, so users
 *     can always exit the app. System exit confirmation dialog appears;
 *     SYSTEM_EXIT_EVENT fires on confirm and we clean up there.
 *   • Check DOUBLE_CLICK_EVENT before CLICK_EVENT.
 */
export function routeGlassesEvents(bridge: EvenAppBridge, a: GlassesActions): () => void {
  return bridge.onEvenHubEvent(event => {
    const pcm = event.audioEvent?.audioPcm

    if (pcm) {
      a.pcm(pcm)
    }

    route(event, bridge, a)
  })
}

/** Everything but the mic: the first thing the event is decides what happens. */
function route(event: EvenHubEvent, bridge: EvenAppBridge, a: GlassesActions) {
  const sysType = eventTypeOf(event.sysEvent)
  const textType = eventTypeOf(event.textEvent)
  const either = (type: OsEventTypeList) => sysType === type || textType === type
  const menuAction = MENU_ACTIONS.get(event.menuItemClickEvent?.itemID)

  if (menuAction) {
    return menuAction(a)
  }

  if (either(OsEventTypeList.DOUBLE_CLICK_EVENT)) {
    return void bridge.shutDownPageContainer(EXIT_WITH_CONFIRM)
  }

  // Press and hold on the right temple (the left one belongs to Even AI): hide or show the text. Only the start of the
  // press counts, the release is not needed.
  if (either(OsEventTypeList.LONG_PRESS_EVENT)) {
    return a.toggleText()
  }

  if (either(OsEventTypeList.CLICK_EVENT)) {
    return a.tap()
  }

  // Swipe on the temple: the firmware scrolls the page itself and sends these events only when the reader hits the
  // edge of the text (checked on the glasses). The rows run newest first, so SCROLL_BOTTOM_EVENT (the bottom edge)
  // means "older". Confirmed on the glasses: swipe down at the end of a page opens older rows.
  if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
    return a.edge('older')
  }

  if (textType === OsEventTypeList.SCROLL_TOP_EVENT) {
    return a.edge('newer')
  }

  if (sysType === OsEventTypeList.FOREGROUND_EXIT_EVENT) {
    return a.background()
  }

  if (sysType === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
    return a.foreground()
  }

  if (
    sysType === OsEventTypeList.SYSTEM_EXIT_EVENT ||
    sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT
  ) {
    a.exit()
  }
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
  if (!envelope) {
    return null
  }

  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}
