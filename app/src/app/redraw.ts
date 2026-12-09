// The one redraw of the glasses: every change of the store, and of the language or the clock format, asks the glasses
// display for a redraw (it has its own debounce). The phone screen follows the store by itself
// (features/status/ui/useStore.ts). followLanguage() does the same for what is drawn in words on the glasses but kept
// outside the store.
import type { AppStore } from '@/features/status'
import { lang, onI18n } from '@/shared/i18n'

export interface RedrawTargets {
  /** Asks the glasses for a redraw: the display reads the header itself. */
  glasses(): void
}

/** Draws now, then after every change, for as long as the page lives. */
export function connectRedraw(store: AppStore, to: RedrawTargets): void {
  const draw = () => to.glasses()

  draw()
  onI18n(draw)
  store.subscribe(draw)
}

export interface WordedTargets {
  /** Labels the glasses menu again in the current language; false (or a throw) when it did not work. */
  menu(): Promise<boolean> | boolean
}

/**
 * The language changed: what is drawn in words on the glasses outside the store is drawn again. The glasses menu is
 * labelled when the page is built (in `menuLang`), so only a new language relabels it, not the clock. A language
 * counts as labelled only when the relabel worked; after a failure the next change asks again.
 */
export function followLanguage(to: WordedTargets, menuLang: string): void {
  let labelled = menuLang
  let busy = false

  async function sync(): Promise<void> {
    if (busy || lang() === labelled) {
      return // a relabel is running (it looks again when done), or the clock changed, not the language
    }

    busy = true
    const wanted = lang()

    try {
      if (await to.menu()) {
        labelled = wanted
      }
    } catch (err) {
      console.error('menu relabel failed:', err)
    } finally {
      busy = false
    }

    if (labelled !== lang() && labelled === wanted) {
      void sync() // the language changed again while the menu was being rebuilt
    }
  }

  onI18n(() => void sync())
}
