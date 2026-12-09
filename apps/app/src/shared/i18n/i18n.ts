import { load, save } from '@/shared/utils'

// Interface language (English / Russian) and the clock format. Both are per-device preferences kept in
// localStorage, with an "auto" choice: the language follows the WebView's, the clock follows the language
// (the phone's own 12/24 h setting cannot be read from a WebView).
import { EN, type Key } from './en'
import { RU } from './ru'

export type { Key }

export type Lang = 'en' | 'ru'
export type LangPref = 'auto' | Lang
export type ClockPref = 'auto' | '12' | '24'

let langPref: LangPref = (['en', 'ru'] as const).find(l => l === load('uiLang')) ?? 'auto'
let clockPref: ClockPref = (['12', '24'] as const).find(c => c === load('clock')) ?? 'auto'
const listeners = new Set<() => void>()

export const getLangPref = () => langPref
export const getClockPref = () => clockPref
/** The WebView's language: Russian, or English for anything else. */
const webViewLang = (): Lang =>
  (globalThis.navigator?.language ?? 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en'

/** The language in use: the choice, or the WebView's when the choice is "auto". */
export const lang = (): Lang => (langPref === 'auto' ? webViewLang() : langPref)

export function setLangPref(p: LangPref) {
  langPref = p
  save('uiLang', p)
  listeners.forEach(f => f())
}

export function setClockPref(p: ClockPref) {
  clockPref = p
  save('clock', p)
  listeners.forEach(f => f())
}

/** Called after the language or the clock format changed, to redraw what was already drawn. */
export const onI18n = (f: () => void) => void listeners.add(f)

/** Text for `key` in the current language; {name} placeholders are filled from `vars`. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  const s = (lang() === 'ru' ? RU : EN)[key]

  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : s
}

export const hasKey = (key: string) => key in EN

/** The server messages that have a translation (`srv.<message>` keys). */
export const serverMessages = (): string[] =>
  Object.keys(EN)
    .filter(k => k.startsWith('srv.'))
    .map(k => k.slice(4))

/** A message from the server or the link ("room is full"): translated when known, else as it came. */
export function tr(message: string): string {
  const key = `srv.${message}` as Key

  return key in EN ? t(key) : message
}

const clockFormats = new Map<string, Intl.DateTimeFormat>() // building a formatter is slow: one per locale and cycle
/** The locale for the clock when the WebView's own is in another language. */
const LOCALES: Record<Lang, string> = { en: 'en-US', ru: 'ru-RU' }
// hourCycle, not hour12: false, which prints midnight as "24:05" in some engines
const HOUR_CYCLES = { auto: undefined, '12': 'h12', '24': 'h23' } as const

/**
 * hh:mm for a unix time in seconds. Auto: the clock the WebView's own locale uses when the interface language
 * is that locale's language (en-GB shows 24 h, en-US 12 h); otherwise the usual one for the language.
 */
export function clockText(ts: number): string {
  const nav = globalThis.navigator?.language ?? ''
  const locale = nav.toLowerCase().startsWith(lang()) ? nav : LOCALES[lang()]
  const hourCycle = HOUR_CYCLES[clockPref]
  const key = `${locale}|${hourCycle}`
  let fmt = clockFormats.get(key)

  if (!fmt) {
    clockFormats.set(
      key,
      (fmt = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle })),
    )
  }

  return fmt.format(ts * 1000)
}
