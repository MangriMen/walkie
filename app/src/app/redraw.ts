// The one redraw of the glasses: every change of the store, and of the language or the clock format, asks the glasses
// display for a redraw (it has its own debounce). The phone screen follows the store by itself (ui/useStore.ts).
// followLanguage() does the same for what is drawn in words on the glasses but kept outside the store.
import { lang, onI18n } from '../shared/i18n'
import type { AppStore } from '../state/model'
import { type PhoneStatus, phoneStatus } from '../state/status'

export interface RedrawTargets {
  /** Asks the glasses for a redraw: the display reads the header itself. */
  glasses(): void
  /** Told the phone status line (or the notice under the join form) at most once per frame. The phone screen needs
   *  none of it: it is for watching the line from outside (the room tests). */
  phone?(status: PhoneStatus): void
}

/** Draws now, then after every change, for as long as the page lives. */
export function connectRedraw(store: AppStore, to: RedrawTargets): void {
  let frame = 0

  function drawPhone() {
    frame = 0
    to.phone?.(phoneStatus(store.get(), Date.now()))
  }

  function changed() {
    if (to.phone && !frame) {
      frame = requestAnimationFrame(drawPhone)
    }

    to.glasses()
  }

  drawPhone()
  to.glasses()
  onI18n(changed)
  store.subscribe(changed)
}

export interface WordedTargets {
  /** Labels the glasses menu again in the current language. */
  menu(): void
}

/**
 * The language changed: what is drawn in words on the glasses outside the store is drawn again. The glasses menu is
 * labelled when the page is built (in `menuLang`), so only a new language relabels it, not the clock.
 */
export function followLanguage(to: WordedTargets, menuLang: string): void {
  let labelled = menuLang

  onI18n(() => {
    if (lang() === labelled) {
      return // the clock changed, not the language
    }

    labelled = lang()
    to.menu()
  })
}
