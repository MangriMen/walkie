// The one redraw: every change of the store, and of the language or the clock format, draws the phone status line
// (at most once per frame) and asks the glasses display for a redraw (it has its own debounce). Nothing else has to
// remember to redraw. followLanguage() does the same for what is drawn in words but kept outside the store.
import { lang, onI18n } from '../shared/i18n'
import type { AppStore } from '../state/model'
import { type PhoneStatus, phoneStatus } from '../state/status'

export interface RedrawTargets {
  /** Draws the phone status line (or the notice under the join form). */
  phone(status: PhoneStatus): void
  /** Asks the glasses for a redraw: the display reads the header itself. */
  glasses(): void
}

/** Draws now, then after every change, for as long as the page lives. */
export function connectRedraw(store: AppStore, to: RedrawTargets): void {
  let frame = 0

  function drawPhone() {
    frame = 0
    to.phone(phoneStatus(store.get(), Date.now()))
  }

  function changed() {
    if (!frame) frame = requestAnimationFrame(drawPhone)
    to.glasses()
  }

  drawPhone()
  to.glasses()
  onI18n(changed)
  store.subscribe(changed)
}

export interface WordedTargets {
  /** Draws the feed on the phone again (its times follow the clock format). */
  feed(): void
  /** Labels the glasses menu again in the current language. */
  menu(): void
}

/**
 * The language or the clock format changed: what is drawn in words outside the store is drawn again. The glasses menu
 * is labelled when the page is built (in `menuLang`), so only a new language relabels it, not the clock.
 */
export function followLanguage(to: WordedTargets, menuLang: string): void {
  let labelled = menuLang

  onI18n(() => {
    to.feed()
    if (lang() === labelled) return // the clock changed, not the language
    labelled = lang()
    to.menu()
  })
}
