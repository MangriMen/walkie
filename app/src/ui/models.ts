import { LANG_NAMES, parseRepo } from '../asr/modelStore'
import { langLabel } from '../speech/label'
import { errText } from '../shared/util'
import { hasKey, onI18n, t } from '../shared/i18n'
import { closeOnBackdrop, el } from './dom'

const ICON_TRASH =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 9Z"/></svg>'

/** The X of a dialog header (a 48 px touch target, like the tools in the bar). */
export const ICON_CLOSE =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z"/></svg>'

/** The speech model dialog (the markup; mountModels wires it). */
export const SHEET_HTML = `<dialog id="sheet" class="sheet" aria-labelledby="sheetTitle" tabindex="-1"><div class="sheet-body">
        <div class="sheet-head">
          <h2 id="sheetTitle" data-i18n="speechTitle"></h2>
          <button id="sheetClose" type="button" class="tool" data-i18n-aria="close">${ICON_CLOSE}</button>
        </div>
        <p class="sub" data-i18n="speechSub"></p>
        <div id="welcome" class="welcome" hidden></div>
        <div id="speechRows" class="models"></div>
        <div id="whisperLang" class="seg-wrap" hidden>
          <span class="seg-label" data-i18n="whisperLang"></span>
          <div class="seg" role="radiogroup" data-i18n-aria="whisperLang">
            <button type="button" role="radio" data-lang="" data-i18n="auto"></button>
            <button type="button" role="radio" data-lang="ru">Русский</button>
            <button type="button" role="radio" data-lang="en">English</button>
          </div>
        </div>
        <p id="speechNote" class="hint"></p>
        <form id="findForm" class="find">
          <h3 data-i18n="addModel"></h3>
          <div class="join-row">
            <input id="findQ" type="search" data-i18n-ph="findPh" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
            <button type="submit" class="ghost" data-i18n="search"></button>
          </div>
          <div id="findRows"></div>
          <p id="findNote" class="hint" data-i18n="findNote"></p>
        </form></div>
      </dialog>`

let sheetEl: HTMLDialogElement
let chipEl: HTMLElement // the chip in the page header that opens the dialog, and its label
let chipLabelEl: HTMLElement
let sheetOpened = false

function openSheet() {
  sheetEl.showModal()
  sheetEl.focus() // not the first button: it would show a focus ring on open
}

/** Wires the dialog and the chip that opens it. Call once, after the markup is in the page. */
export function mountModels(app: HTMLElement) {
  sheetEl = app.querySelector('#sheet')!
  chipEl = app.querySelector('#speechBtn')!
  chipLabelEl = app.querySelector('#speechChip')!
  chipEl.onclick = openSheet
  app
    .querySelectorAll<HTMLButtonElement>('#whisperLang button')
    .forEach(b => (b.onclick = () => speechHandler.setLang(b.dataset.lang!)))
  app.querySelector<HTMLFormElement>('#findForm')!.onsubmit = e => (e.preventDefault(), void find())
  app.querySelector<HTMLButtonElement>('#sheetClose')!.onclick = () => sheetEl.close()
  closeOnBackdrop(sheetEl)
  onI18n(showFindNote) // a search result has no data-i18n mark: it is worded again in the new language
}

// ---- speech model picker -------------------------------------------------------------------

interface SpeechRow {
  id: string
  lang: string
  title: string
  note: string
  bytes: number
  installed: boolean
  progress: number | null // 0..1 while downloading
}
interface SpeechHandler {
  select(id: string): void
  /** First run: use this model and fetch it. */
  pick(id: string): void
  download(id: string): void
  remove(id: string): void
  cancel(id: string): void
  setLang(lang: string): void
  search(q: string): Promise<{ repo: string; added: boolean }[]>
  add(repo: string): Promise<void>
}
let speechHandler: SpeechHandler = {
  select() {},
  pick() {},
  download() {},
  remove() {},
  cancel() {},
  setLang() {},
  search: async () => [],
  add: async () => {},
}
export function setSpeechHandler(h: SpeechHandler) {
  speechHandler = h
}

/**
 * One row per model, grouped by language. Tapping an installed row picks it; others offer Download.
 * whisperLang: null hides the language switch (it only applies to Whisper models).
 */
export function setSpeech(rows: SpeechRow[], activeId: string | null, note: string, whisperLang: string | null) {
  const current = rows.find(r => r.id === activeId)
  chipLabelEl.textContent = current ? langLabel(current) : t('chooseChip')
  chipEl.classList.toggle('attn', !current || !current.installed)
  setWelcome(rows, !current)
  // first run (nothing chosen) or the chosen model is not on the phone yet: open the picker once
  if ((!current || !current.installed) && !sheetOpened && !sheetEl.open) {
    sheetOpened = true
    openSheet()
  }
  const list = document.querySelector('#speechRows')!
  list.replaceChildren()
  const langs = [...new Set(rows.map(r => r.lang))]
  for (const lang of langs) {
    const group = el('section', 'group')
    group.append(el('h3', '', lang === 'multi' ? t('manyLangs') : (LANG_NAMES[lang] ?? lang.toUpperCase())))
    for (const r of rows.filter(x => x.lang === lang)) group.append(modelRow(r, r.id === activeId))
    list.append(group)
  }
  const lang = document.querySelector<HTMLElement>('#whisperLang')!
  lang.hidden = whisperLang === null
  for (const b of lang.querySelectorAll('button')) {
    b.setAttribute('aria-checked', String(b.dataset.lang === whisperLang))
    b.classList.toggle('on', b.dataset.lang === whisperLang)
  }
  const n = document.querySelector<HTMLElement>('#speechNote')!
  n.textContent = note
  n.classList.toggle('err', !!note)
}

const mb = (b: number) => Math.round(b / 1e6)
const progressText = (frac: number, bytes: number) => t('downloading', { a: mb(frac * bytes), b: mb(bytes), mb: t('mb') })

/** What a model row says under its title: our own wording for the built-in models, the repo's for added ones. */
const modelNote = (r: SpeechRow) =>
  hasKey(`model.${r.id}`) ? t(`model.${r.id}` as never) : r.note.replace(/ · Hugging Face$/, '')

/** First run: three big choices by language, each one a recommended model; one tap picks it and starts the download. */
const WELCOME = [
  { id: 'gigaam-v4', label: 'welcomeRu', tag: 'welcomeBest' },
  { id: 'en-small', label: 'welcomeEn', tag: 'welcomeFast' },
  { id: 'whisper-base', label: 'welcomeOther', tag: '' },
] as const
function setWelcome(rows: SpeechRow[], show: boolean) {
  const box = document.querySelector<HTMLElement>('#welcome')!
  box.hidden = !show
  box.replaceChildren()
  if (!show) return
  box.append(el('h3', '', t('welcomeTitle')))
  for (const w of WELCOME) {
    const r = rows.find(x => x.id === w.id)
    if (!r) continue
    const b = el('button', 'welcome-card') as HTMLButtonElement
    b.type = 'button'
    b.append(
      el('span', 'model-title', t(w.label)),
      el('span', 'model-note', [r.title, `${mb(r.bytes)} ${t('mb')}`, w.tag && t(w.tag)].filter(Boolean).join(' · ')),
    )
    b.onclick = () => speechHandler.pick(r.id)
    box.append(b)
  }
  box.append(el('p', 'hint', t('welcomeAlso')))
}

/** Updates the bar and the text of a row that is already showing a download (no list rebuild per chunk). */
export function setProgress(id: string, frac: number) {
  const row = [...document.querySelectorAll<HTMLElement>('#speechRows .model')].find(r => r.dataset.id === id)
  const bar = row?.querySelector<HTMLElement>('.bar-progress')
  if (!row || !bar) return
  const pct = String(Math.round(frac * 100))
  bar.setAttribute('aria-valuenow', pct)
  bar.querySelector<HTMLElement>('.bar-fill')!.style.width = `${pct}%`
  row.querySelector('.model-note')!.textContent = progressText(frac, Number(row.dataset.bytes))
}

function modelRow(r: SpeechRow, isActive: boolean): HTMLElement {
  const row = el('div', `model${isActive ? ' active' : ''}`)
  row.dataset.id = r.id
  row.dataset.bytes = String(r.bytes)
  const body = r.installed ? (el('button', 'model-pick') as HTMLButtonElement) : el('div', 'model-pick')
  if (body instanceof HTMLButtonElement) {
    body.type = 'button'
    body.setAttribute('role', 'radio')
    body.setAttribute('aria-checked', String(isActive))
    body.onclick = () => speechHandler.select(r.id)
  }
  const text = el('span', 'model-text')
  const note =
    r.progress === null
      ? `${modelNote(r)} · ${mb(r.bytes)} ${t('mb')}${r.bytes > 150e6 ? ` · ${t('lotsRam')}` : ''}`
      : progressText(r.progress, r.bytes)
  text.append(el('span', 'model-title', r.title), el('span', 'model-note', note))
  body.append(el('span', 'radio'), text)
  row.append(body)
  const side = el('div', 'model-side')
  row.append(side)
  if (r.progress !== null) {
    const stop = el('button', 'ghost small', t('cancel')) as HTMLButtonElement
    stop.type = 'button'
    stop.onclick = () => speechHandler.cancel(r.id)
    side.append(stop)
    const bar = el('div', 'bar-progress')
    bar.setAttribute('role', 'progressbar')
    bar.setAttribute('aria-valuemin', '0')
    bar.setAttribute('aria-valuemax', '100')
    bar.setAttribute('aria-valuenow', String(Math.round(r.progress * 100)))
    const fill = el('div', 'bar-fill')
    fill.style.width = `${Math.round(r.progress * 100)}%`
    bar.append(fill)
    row.append(bar)
  } else if (!r.installed) {
    const b = el('button', 'ghost small', t('download')) as HTMLButtonElement
    b.type = 'button'
    b.onclick = () => speechHandler.download(r.id)
    side.append(b)
  } else {
    side.append(el('span', isActive ? 'model-state ok' : 'model-state', isActive ? t('inUse') : t('ready')))
    // a trash icon; the first tap arms it ("Delete?"), the second deletes, so a slip does not throw away a download
    const del = el('button', 'icon') as HTMLButtonElement
    del.type = 'button'
    del.innerHTML = ICON_TRASH
    del.setAttribute('aria-label', t('deleteLabel', { title: r.title }))
    del.onclick = () => {
      if (del.classList.contains('armed')) return speechHandler.remove(r.id)
      del.classList.add('armed')
      del.replaceChildren(t('deleteQ'))
      window.setTimeout(() => (del.classList.remove('armed'), (del.innerHTML = ICON_TRASH)), 3000)
    }
    side.append(del)
  }
  return row
}

// ---- finding more models ---------------------------------------------------------------------

let finding = false
let findSay: (() => string) | null = null
let findErr = false
function showFindNote() {
  if (!findSay) return
  const note = document.querySelector<HTMLElement>('#findNote')!
  note.textContent = findSay()
  note.classList.toggle('err', findErr)
}
async function find() {
  const q = document.querySelector<HTMLInputElement>('#findQ')!.value.trim()
  const rows = document.querySelector('#findRows')!
  const note = document.querySelector<HTMLElement>('#findNote')!
  // kept as a function: the text is written again when the language changes (see applyStatic)
  const say = (text: () => string, err = false) => {
    findSay = text
    findErr = err
    note.removeAttribute('data-i18n')
    showFindNote()
  }
  if (!q || finding) return
  finding = true
  rows.replaceChildren()
  say(() => t('searching'))
  try {
    // "owner/name" or a link: add that repo directly, no search
    const isLink = /[/]/.test(q)
    const repo = isLink ? parseRepo(q) : null
    if (isLink && !repo) {
      say(() => t('notRepo'), true)
    } else if (repo) {
      await speechHandler.add(repo)
      say(() => t('addedSee'))
    } else {
      const found = await speechHandler.search(q)
      say(() => (found.length ? '' : t('nothingFound')))
      for (const f of found) {
        const row = el('div', 'found')
        row.append(el('span', 'found-name', f.repo))
        const b = el('button', 'ghost small', f.added ? t('added') : t('add')) as HTMLButtonElement
        b.type = 'button'
        b.disabled = f.added
        b.onclick = async () => {
          b.disabled = true
          b.textContent = '…'
          try {
            await speechHandler.add(f.repo)
            b.textContent = t('added')
          } catch (err) {
            b.disabled = false
            b.textContent = t('add')
            say(() => `${f.repo}: ${errText(err)}`, true)
          }
        }
        row.append(b)
        rows.append(row)
      }
    }
  } catch (err) {
    say(() => errText(err), true)
  }
  finding = false
}
