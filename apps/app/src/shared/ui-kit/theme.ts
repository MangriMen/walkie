// The colour theme: follows the phone ("system", the CSS `prefers-color-scheme`) or is forced light or dark. The choice
// is a per-device preference in localStorage; the page marks a forced one with `data-theme` on <html> (styles.css).
import { load, save } from '@/shared/utils'

export type ThemePref = 'system' | 'light' | 'dark'

let pref: ThemePref = (['light', 'dark'] as const).find(p => p === load('theme')) ?? 'system'

export const getThemePref = () => pref

/** Marks the page with the chosen theme; "system" leaves it unmarked, so the phone decides. */
export function applyTheme() {
  const root = document.documentElement

  if (pref === 'system') {
    delete root.dataset.theme
  } else {
    root.dataset.theme = pref
  }
}

export function setThemePref(p: ThemePref) {
  pref = p
  save('theme', p)
  applyTheme()
}
