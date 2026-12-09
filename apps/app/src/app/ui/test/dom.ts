// Helpers for the phone screen tests (app/test/ui-*.test.ts, run in happy-dom: see vitest.config.mts).
//
// These tests pin the behaviour of the phone screen. They go through the public interface of `app/ui` (what main.ts
// and app/ use: mountUi with the store, and what it returns: connect, fillForm, putBack, showFeed, speech.show /
// speech.progress) and look at the page the way a user does: by role, accessible name, label and visible text. Where
// that is not enough they use element ids; those ids (and the few classes and data attributes marked "contract" in
// the tests) are part of the contract.
//
// Ids in use: #app (the mount point), #room, #server, #key (join form fields), #hint (the line under the join form),
// #advanced (the folded server/key section), #say (the typed message), #feed, #bar (data-kind: the dot),
// #roomCode, #roomCheck, #settings, #sheet, #qrSheet, #qrText, #qrCheck, #speechNote, #findNote, #findQ, #logText.
//
// Solid applies updates in a microtask, as a browser does after each user event. So the helpers that look at the page
// draw what is pending first, and the ones that type draw after typing; redraw() does it by hand.
import { vi } from 'vitest'

import type { State } from '@/features/status/model/model'

import type { Intents, Ui as Screen } from '../index'

/** The page under test: what mountUi() returned and the store it follows. */
export type Ui = Screen & {
  store: import('@/features/status/model/model').AppStore
  /** A store patch (what the app's controllers do). */
  set(patch: Partial<State>): void
}

/** The intents a test leaves out: a tap does nothing, a model search finds nothing. */
export const NO_INTENTS: Intents = {
  join() {},
  leave() {},
  say: () => false,
  speech: {
    select() {},
    pick() {},
    download() {},
    remove() {},
    cancel() {},
    setLang() {},
    search: async () => [],
    add: async () => {},
  },
}

let flushNow = () => {}

/** Draws what is pending (Solid's flush() of the page's own module instance). */
export const redraw = () => flushNow()

/**
 * A fresh page with fresh modules: i18n keeps its language, so each test starts from a new import. `uiLang` is the
 * saved language preference (localStorage). `intents` are connected at once when given (the ones left out do nothing);
 * without them nothing is connected.
 */
export async function mount(
  opts: {
    uiLang?: 'en' | 'ru'
    hiddenAlert?: '0' | '1'
    theme?: 'light' | 'dark'
    intents?: Partial<Intents>
  } = {},
): Promise<Ui> {
  vi.resetModules()
  freshPage(opts)
  const ui = await import('../index')
  const { flush } = await import('solid-js') // the instance the page uses (vi.resetModules gives a new one)
  const { createStore } = await import('@/features/status/model/store')
  const { initialState } = await import('@/features/status/model/model')
  flushNow = flush
  const store = createStore(initialState())
  const screen = ui.mountUi(document.querySelector<HTMLElement>('#app')!, { store })

  if (opts.intents) {
    screen.connect({ ...NO_INTENTS, ...opts.intents })
  }

  return { ...screen, store, set: patch => store.set(patch) }
}

/** An empty page and storage, with the saved preferences asked for. */
function freshPage(opts: { uiLang?: string; hiddenAlert?: string; theme?: string }) {
  localStorage.clear()
  delete document.documentElement.dataset.theme

  if (opts.theme) {
    localStorage.setItem('theme', opts.theme)
  }

  if (opts.uiLang) {
    localStorage.setItem('uiLang', opts.uiLang)
  }

  if (opts.hiddenAlert) {
    localStorage.setItem('hiddenAlert', opts.hiddenAlert)
  }

  document.documentElement.lang = ''
  document.head.innerHTML = ''
  document.body.innerHTML = '<div id="app"></div>'
}

/** The one element matching `sel` (throws if there is none). */
export function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  redraw()
  const e = root.querySelector<T>(sel)

  if (!e) {
    throw new Error(`no element ${sel}`)
  }

  return e
}

/** What a screen reader calls the element: its aria-label, else its text. */
export const nameOf = (e: Element) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()

const matches = (text: string, name: string | RegExp) =>
  typeof name === 'string' ? text === name : name.test(text)

/** The element with `role` (or that tag: button, input...) whose accessible name is `name`. Exactly one must match. */
export function byRole<T extends HTMLElement = HTMLElement>(
  role: string,
  name: string | RegExp,
  root: ParentNode = document,
): T {
  redraw()
  const all = [...root.querySelectorAll<T>(`[role="${role}"], ${role}:not([role])`)].filter(e =>
    matches(nameOf(e), name),
  )

  if (all.length !== 1) {
    throw new Error(`${all.length} ${role} elements named ${String(name)}`)
  }

  return all[0]
}

export const button = (name: string | RegExp, root: ParentNode = document) =>
  byRole<HTMLButtonElement>('button', name, root)

/** The buttons named `name`, if any (for "is there such a button" checks). */
export function buttons(name: string | RegExp, root: ParentNode = document) {
  redraw()

  return [...root.querySelectorAll<HTMLButtonElement>('button')].filter(b =>
    matches(nameOf(b), name),
  )
}

/** The radio named `option` in the radio group named `group`. */
export const radio = (group: string, option: string) =>
  byRole<HTMLElement>('radio', option, byRole('radiogroup', group))

/** The field a <label> with this text points to. */
export function field(label: string | RegExp): HTMLInputElement {
  redraw()
  const all = [...document.querySelectorAll('label')].filter(l =>
    matches((l.textContent ?? '').trim(), label),
  )

  if (all.length !== 1) {
    throw new Error(`${all.length} labels ${String(label)}`)
  }

  return $<HTMLInputElement>(`#${all[0].htmlFor}`)
}

/** On screen as far as the DOM can tell: no `hidden` on it or above it, not inside a closed dialog. */
export function visible(e: Element): boolean {
  redraw()

  for (let n: Element | null = e; n; n = n.parentElement) {
    if (n.hasAttribute('hidden') || (n instanceof HTMLDialogElement && !n.open)) {
      return false
    }
  }

  return true
}

/** Types into a field the way the browser reports it: the new value, then an `input` event. */
export function typeInto(input: HTMLInputElement, value: string) {
  input.focus()
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  redraw()
}

/**
 * Enter in a field. happy-dom has no implicit form submission; a browser submits the form when its field gets Enter
 * and the form has a submit button, so that is what this checks and does.
 */
export function pressEnter(input: HTMLInputElement) {
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  const form = input.form

  if (!form) {
    throw new Error('Enter outside a form submits nothing')
  }

  if (!form.querySelector('button[type="submit"], button:not([type])')) {
    throw new Error('the form has no submit button')
  }

  form.requestSubmit()
  redraw()
}

/** Lets pending promises (an awaited handler, a dynamic import) settle. */
export const settle = () => new Promise(r => setTimeout(r, 0))
