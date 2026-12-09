// The words on the screen follow the language and the clock format. t() here is shared/i18n's t() read through a
// signal that every change of either bumps, so whatever a component draws with it is drawn again.
import { createSignal } from 'solid-js'

import { type Key, getLangPref, onI18n, t as translate } from '@/shared/i18n'

const [version, setVersion] = createSignal(0)

onI18n(() => {
  setVersion(v => v + 1)
  markLang()
})

/** The text for `key` in the current language, redrawn when the language changes. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  version()

  return translate(key, vars)
}

/** Text built by another function that reads the language or the clock format (clockText, langLabel, phoneStatus). */
export function worded<T>(build: () => T): T {
  version()

  return build()
}

/** The page's lang attribute: the chosen language, none for "auto" (the WebView's own). */
export function markLang() {
  const pref = getLangPref()
  document.documentElement.lang = pref === 'auto' ? '' : pref
}
