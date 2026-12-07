import { generateSecret, secretOk } from './crypto'
import { LANG_NAMES, langLabel, parseRepo } from './asr/modelStore'
import { errText } from './util'
import { t, hasKey, clockText, onI18n, getLangPref, setLangPref, getClockPref, setClockPref, type LangPref, type ClockPref } from './i18n'

export type Status = 'connecting' | 'listening' | 'paused' | 'error'

let roomEl: HTMLElement
let codeEl: HTMLElement
let sayEl: HTMLFormElement
let statusEl: HTMLElement
let feedEl: HTMLElement
let joinEl: HTMLFormElement
let leaveEl: HTMLButtonElement
let footerEl: HTMLElement
let sheetEl: HTMLDialogElement

const ICON_TRASH =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 9Z"/></svg>'

const ICON_MENU =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M3 5h18v2H3V5Zm0 6h18v2H3v-2Zm0 6h18v2H3v-2Z"/></svg>'

const ICON_MIC =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1A7 7 0 0 0 19 12h-2Z"/></svg>'

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="app">
      <header class="bar">
        <h1 id="title">Walkie</h1>
        <div class="actions">
          <button id="speechBtn" type="button" class="chip" aria-haspopup="dialog" data-i18n-aria="speechAria">${ICON_MIC}<span id="speechChip">…</span></button>
          <button id="settingsBtn" type="button" class="chip icon-chip" aria-haspopup="dialog" data-i18n-aria="settingsAria">${ICON_MENU}</button>
        </div>
      </header>

      <section id="roomCard" class="card room" hidden>
        <div class="room-top">
          <div id="roomCode" class="room-code"></div>
          <button id="leave" type="button" class="ghost small" data-i18n="leave"></button>
        </div>
        <div id="status" class="status" role="status"></div>
      </section>

      <form id="joinForm" class="card join">
        <label for="room" data-i18n="roomSecret"></label>
        <div class="join-row">
          <input id="room" placeholder="K7M2-QX9R-ABCD-1234" required minlength="12" maxlength="64" enterkeyhint="go" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off">
          <button type="submit" data-i18n="join"></button>
        </div>
        <button id="newRoom" type="button" class="ghost" data-i18n="newRoom"></button>
        <label for="server"><span data-i18n="server"></span> <span class="opt" data-i18n="optional"></span></label>
        <input id="server" class="plain" data-i18n-ph="serverPh" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
        <label for="key"><span data-i18n="accessKey"></span> <span class="opt" data-i18n="optional"></span></label>
        <input id="key" class="plain" data-i18n-ph="keyPh" maxlength="64" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
        <p id="hint" class="hint"></p>
      </form>

      <section id="feed" class="feed" hidden></section>
      <form id="sayForm" class="say" hidden>
        <input id="say" data-i18n-ph="sayPh" data-i18n-aria="sayAria" enterkeyhint="send" autocomplete="off">
        <button type="submit" data-i18n="sayBtn"></button>
      </form>
      <p id="footer" class="foot" data-i18n="footer" hidden></p>

      <dialog id="sheet" class="sheet" aria-labelledby="sheetTitle" tabindex="-1">
        <div class="sheet-head">
          <h2 id="sheetTitle" data-i18n="speechTitle"></h2>
          <button id="sheetClose" type="button" class="ghost small" data-i18n="done"></button>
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
        </form>
      </dialog>

      <dialog id="settings" class="sheet" aria-labelledby="settingsTitle" tabindex="-1">
        <div class="sheet-head">
          <h2 id="settingsTitle" data-i18n="settings"></h2>
          <button id="settingsClose" type="button" class="ghost small" data-i18n="done"></button>
        </div>
        <div class="seg-wrap">
          <span class="seg-label" data-i18n="language"></span>
          <div class="seg" id="langSeg" role="radiogroup" data-i18n-aria="language">
            <button type="button" role="radio" data-v="auto" data-i18n="auto"></button>
            <button type="button" role="radio" data-v="en">English</button>
            <button type="button" role="radio" data-v="ru">Русский</button>
          </div>
        </div>
        <div class="seg-wrap">
          <span class="seg-label" data-i18n="clock"></span>
          <div class="seg" id="clockSeg" role="radiogroup" data-i18n-aria="clock">
            <button type="button" role="radio" data-v="auto" data-i18n="auto"></button>
            <button type="button" role="radio" data-v="12" data-i18n="h12"></button>
            <button type="button" role="radio" data-v="24" data-i18n="h24"></button>
          </div>
        </div>
      </dialog>
    </main>
  `
  roomEl = app.querySelector('#roomCard')!
  codeEl = app.querySelector('#roomCode')!
  sayEl = app.querySelector('#sayForm')!
  statusEl = app.querySelector('#status')!
  feedEl = app.querySelector('#feed')!
  joinEl = app.querySelector('#joinForm')!
  leaveEl = app.querySelector('#leave')!
  footerEl = app.querySelector('#footer')!
  sheetEl = app.querySelector('#sheet')!
  app.querySelector<HTMLButtonElement>('#speechBtn')!.onclick = openSheet
  app.querySelectorAll<HTMLButtonElement>('#whisperLang button').forEach(b => (b.onclick = () => speechHandler.setLang(b.dataset.lang!)))
  app.querySelector<HTMLFormElement>('#findForm')!.onsubmit = e => (e.preventDefault(), void find())
  app.querySelector<HTMLButtonElement>('#sheetClose')!.onclick = () => sheetEl.close()
  const settingsEl = app.querySelector<HTMLDialogElement>('#settings')!
  app.querySelector<HTMLButtonElement>('#settingsBtn')!.onclick = () => (settingsEl.showModal(), settingsEl.focus())
  app.querySelector<HTMLButtonElement>('#settingsClose')!.onclick = () => settingsEl.close()
  for (const d of [sheetEl, settingsEl]) {
    // A tap on the backdrop closes a dialog. Its own padding is the dialog element too, so the target alone
    // cannot tell them apart: only a click outside its box counts.
    d.addEventListener('click', e => {
      if (e.target !== d) return
      const r = d.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close()
    })
  }
  app.querySelectorAll<HTMLButtonElement>('#langSeg button').forEach(b => (b.onclick = () => setLangPref(b.dataset.v as LangPref)))
  app.querySelectorAll<HTMLButtonElement>('#clockSeg button').forEach(b => (b.onclick = () => setClockPref(b.dataset.v as ClockPref)))
  onI18n(applyStatic)
  applyStatic()
  injectStyles()
}

/** Fills every element marked data-i18n / data-i18n-ph / data-i18n-aria, and the selected buttons of the settings. */
function applyStatic() {
  document.documentElement.lang = getLangPref() === 'auto' ? '' : getLangPref()
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(e => (e.textContent = t(e.dataset.i18n as never)))
  document.querySelectorAll<HTMLElement>('[data-i18n-ph]').forEach(e => e.setAttribute('placeholder', t(e.dataset.i18nPh as never)))
  document.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach(e => e.setAttribute('aria-label', t(e.dataset.i18nAria as never)))
  showFindNote() // a search result (its data-i18n mark is gone) is worded again in the new language
  const hint = document.querySelector<HTMLElement>('#hint')
  if (hint && !hint.classList.contains('err')) hint.textContent = t('hint')
  for (const [id, now] of [['#langSeg', getLangPref()], ['#clockSeg', getClockPref()]] as const)
    document.querySelectorAll<HTMLElement>(`${id} button`).forEach(b => {
      b.classList.toggle('on', b.dataset.v === now)
      b.setAttribute('aria-checked', String(b.dataset.v === now))
    })
}

function openSheet() {
  sheetEl.showModal()
  sheetEl.focus() // not the first button: it would show a focus ring on open
}

/** The relay address typed on the join screen ('' = the default one). */
export const getServer = () => document.querySelector<HTMLInputElement>('#server')!.value.trim()
export const setServer = (v: string) => (document.querySelector<HTMLInputElement>('#server')!.value = v)
/** The relay access key typed on the join screen ('' = none). */
export const getKey = () => document.querySelector<HTMLInputElement>('#key')!.value.trim()
export const setKey = (v: string) => (document.querySelector<HTMLInputElement>('#key')!.value = v)

export function setRoomHandler(join: (code: string) => void, leave: () => void) {
  joinEl.onsubmit = e => {
    e.preventDefault()
    const code = joinEl.querySelector<HTMLInputElement>('#room')!.value.trim()
    if (secretOk(code)) join(code)
  }
  // 16 random characters = 80 bits: the room id and the key are derived from it, so it must not be guessable
  joinEl.querySelector<HTMLButtonElement>('#newRoom')!.onclick = () => join(generateSecret())
  leaveEl.onclick = leave
}

/** Outside a room (code = '') only the join form is shown; inside, the room header and feed. */
export function setRoomView(code: string) {
  const inRoom = !!code
  codeEl.textContent = code
  roomEl.hidden = !inRoom
  joinEl.hidden = inRoom
  feedEl.hidden = !inRoom
  sayEl.hidden = !inRoom
  footerEl.hidden = !inRoom
  if (inRoom) joinEl.querySelector<HTMLInputElement>('#room')!.blur()
}

/** The typed message: say() returns false when it could not be sent (the text stays in the field). */
export function setSayHandler(say: (text: string) => boolean) {
  const input = sayEl.querySelector<HTMLInputElement>('#say')!
  sayEl.onsubmit = e => {
    e.preventDefault()
    const text = input.value.trim()
    if (text && say(text)) input.value = ''
    input.focus() // keeps the keyboard up for the next message
  }
}

/** Error shown on the join screen (the status line only exists inside a room). '' restores the hint. */
export function setNotice(text: string) {
  const h = document.querySelector<HTMLElement>('#hint')!
  h.textContent = text || t('hint')
  h.classList.toggle('err', !!text)
}

export function setStatus(kind: Status, text: string) {
  statusEl.className = `status status-${kind}`
  statusEl.textContent = text
}

// ---- speech model picker -------------------------------------------------------------------

export interface SpeechRow {
  id: string
  lang: string
  title: string
  note: string
  bytes: number
  installed: boolean
  progress: number | null // 0..1 while downloading
}
export interface SpeechHandler {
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

/** The speech chip is only shown when recognition runs on the phone (there is nothing to pick otherwise). */
export function showSpeechButton(show: boolean) {
  document.querySelector<HTMLElement>('#speechBtn')!.hidden = !show
}

let sheetOpened = false

/**
 * One row per model, grouped by language. Tapping an installed row picks it; others offer Download.
 * whisperLang: null hides the language switch (it only applies to Whisper models).
 */
export function setSpeech(rows: SpeechRow[], activeId: string | null, note: string, whisperLang: string | null) {
  const current = rows.find(r => r.id === activeId)
  document.querySelector('#speechChip')!.textContent = current ? langLabel(current) : t('chooseChip')
  document.querySelector('#speechBtn')!.classList.toggle('attn', !current || !current.installed)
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
const modelNote = (r: SpeechRow) => (hasKey(`model.${r.id}`) ? `${t(`model.${r.id}` as never)} · Hugging Face` : r.note)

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
  box.append(el('h3', '', t('welcomeTitle')), el('p', 'sub', t('welcomeSub')))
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
  const note = r.progress === null ? `${modelNote(r)} · ${mb(r.bytes)} ${t('mb')}${r.bytes > 150e6 ? ` · ${t('lotsRam')}` : ''}` : progressText(r.progress, r.bytes)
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
    const b = el('button', 'small', t('download')) as HTMLButtonElement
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

// ---- feed ----------------------------------------------------------------------------------

export function setFeed(msgs: { uid: number; name: string; text: string; ts: number }[], myUid: number) {
  const stick = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 40
  feedEl.replaceChildren()
  if (!msgs.length) feedEl.append(el('div', 'empty', t('emptyFeed')))
  let prev: (typeof msgs)[number] | undefined
  for (const m of msgs) {
    const mine = m.uid === myUid
    const sameAuthor = prev && prev.uid === m.uid && prev.name === m.name && m.ts - prev.ts < 120
    const box = el('div', `msg${mine ? ' mine' : ''}${sameAuthor ? ' cont' : ''}`)
    if (!sameAuthor) {
      const who = el('div', 'who')
      who.append(el('span', '', mine ? t('you') : m.name), el('time', '', clockText(m.ts)))
      box.append(who)
    }
    box.append(el('div', 'txt', m.text))
    feedEl.append(box)
    prev = m
  }
  if (stick) feedEl.scrollTop = feedEl.scrollHeight
}

function el(tag: string, cls: string, text = ''): HTMLElement {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  e.textContent = text
  return e
}

function injectStyles() {
  const css = `
    /* Even Hub phone-side tokens (design-guidelines): dark palette, yellow accent, 4/8 px grid. No glasses green here. */
    :root { color-scheme: dark; --bg:#111111; --surface:#1A1A1A; --field:rgba(255,255,255,0.08); --line:rgba(255,255,255,0.12);
      --text:#FFFFFF; --dim:#8A8A8A; --accent:#FEF991; --on-accent:#232323; --red:#FF453A;
      --r:12px; --h:48px; --h-sm:36px; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text);
      font: 400 16px/1.4 'FK Grotesk Neue', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', system-ui, sans-serif; letter-spacing: -0.01em;
      touch-action: manipulation; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
    #app { height: 100%; }
    [hidden] { display: none !important; }
    .app { display: flex; flex-direction: column; gap: 16px; height: 100%; max-width: 640px; margin: 0 auto;
      padding: max(20px, env(safe-area-inset-top)) 20px max(16px, env(safe-area-inset-bottom)); }

    /* top row: the name and the two chips; in a room, a card under it holds the code, Leave and the status */
    .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: var(--h-sm); }
    h1 { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: -0.02em; }
    .actions { display: flex; align-items: center; gap: 8px; }
    .icon-chip { width: var(--h-sm); padding: 0; }
    .room { gap: 10px; padding: 12px 12px 12px 16px; }
    .room-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .room-code { min-width: 0; overflow-wrap: anywhere; font: 600 15px/1.3 ui-monospace, 'SF Mono', Menlo, monospace; letter-spacing: 0.06em; font-variant-numeric: tabular-nums; }
    .room .status { align-items: flex-start; padding-right: 4px; }
    .room .status::before { margin-top: 5px; }
    .say { display: flex; gap: 8px; }
    .say input { flex: 1; min-width: 0; height: var(--h); padding: 0 16px; border-radius: var(--r); border: 0; background: var(--field); color: var(--text); font: inherit; letter-spacing: 0; }
    .say input::placeholder { color: rgba(255,255,255,0.35); }
    .say input:focus { outline: 2px solid var(--accent); outline-offset: 0; }

    .status { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--dim); letter-spacing: 0; }
    .status::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--dim); flex: none; }
    .status-paused { color: var(--text); }
    .status-paused::before { background: var(--accent); }
    .status-listening { color: var(--text); }
    .status-listening::before { background: var(--red); animation: blink 1s infinite; }
    .status-error { color: var(--red); }
    .status-error::before { background: var(--red); }
    @keyframes blink { 50% { opacity: 0.25; } }

    /* one button shape: 12 px corners; 48 px tall (36 px "small"); primary = accent, ghost = outline, chip = field */
    button { font: inherit; font-weight: 500; min-height: var(--h); padding: 0 20px; border-radius: var(--r); border: 0;
      background: var(--accent); color: var(--on-accent); }
    button:active { filter: brightness(0.9); }
    button.ghost { background: transparent; color: var(--text); border: 1px solid var(--line); }
    button.small { min-height: var(--h-sm); padding: 0 12px; font-size: 14px; }
    .chip { display: inline-flex; align-items: center; justify-content: center; gap: 8px; background: var(--field); color: var(--text);
      border: 0; min-height: var(--h-sm); padding: 0 12px; font-size: 14px; position: relative; }
    .chip.attn::after { content: ''; position: absolute; top: -2px; right: -2px; width: 8px; height: 8px; border-radius: 50%; background: var(--red); }

    .card { background: var(--surface); border-radius: 16px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .join label, .group h3 { font-size: 11px; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; color: var(--dim); }
    .join label { display: block; }
    .join-row { display: flex; gap: 8px; }
    .join .opt { text-transform: none; letter-spacing: 0; }
    .join input.plain { height: var(--h); padding: 0 16px; border-radius: var(--r); border: 0; background: var(--field); color: var(--text); font: inherit; font-size: 14px; letter-spacing: 0; text-transform: none; }
    .join input.plain::placeholder { color: rgba(255,255,255,0.3); }
    .join input.plain:focus { outline: 2px solid var(--accent); outline-offset: 0; }
    .join-row input { flex: 1; min-width: 0; height: var(--h); padding: 0 16px; border-radius: var(--r); border: 0;
      background: var(--field); color: var(--text); font: 500 20px/1 ui-monospace, 'SF Mono', Menlo, monospace; letter-spacing: 0.16em; text-transform: uppercase; }
    .join input::placeholder { color: rgba(255,255,255,0.2); }
    .join input:focus { outline: 2px solid var(--accent); outline-offset: 0; }
    .join-row button { min-width: 88px; }
    .join > button { width: 100%; }
    .hint { margin: 0; font-size: 13px; color: var(--dim); letter-spacing: 0; }
    .hint.err { color: var(--red); }

    .feed { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 4px; }
    .empty { margin: auto; text-align: center; color: var(--dim); white-space: pre-line; }
    .msg { align-self: flex-start; max-width: 82%; background: var(--surface); border-radius: 16px 16px 16px 4px; padding: 8px 12px; margin-top: 8px; }
    .msg.cont { margin-top: 0; }
    .msg.mine { align-self: flex-end; background: rgba(254,249,145,0.14); border-radius: 16px 16px 4px 16px; }
    .who { display: flex; gap: 8px; align-items: baseline; font-size: 13px; color: var(--dim); font-weight: 500; letter-spacing: 0; }
    .who time { font-weight: 400; opacity: 0.8; }
    .txt { white-space: pre-wrap; word-break: break-word; }
    .foot { margin: 0; font-size: 13px; color: var(--dim); text-align: center; letter-spacing: 0; }

    .sheet { width: 100%; max-width: 640px; margin: auto auto 0; padding: 20px 20px max(20px, env(safe-area-inset-bottom)); border: 0;
      border-radius: 24px 24px 0 0; background: var(--bg); color: var(--text); max-height: 85vh; overflow: auto; }
    .sheet:focus { outline: none; }
    .sheet::backdrop { background: rgba(0,0,0,0.6); }
    .sheet-head { display: flex; align-items: center; justify-content: space-between; }
    .sheet h2 { margin: 0; font-size: 18px; font-weight: 500; letter-spacing: -0.01em; }
    .sub { margin: 4px 0 16px; font-size: 13px; color: var(--dim); letter-spacing: 0; }
    .group { margin-bottom: 16px; }
    .group h3 { margin: 0 0 8px; }
    .model { display: grid; grid-template-columns: 1fr auto; align-items: center; column-gap: 8px; min-height: 64px; padding: 8px 8px 8px 16px;
      background: var(--surface); border: 1px solid transparent; border-radius: var(--r); margin-bottom: 8px; }
    .model.active { border-color: var(--accent); }
    .model-pick { all: unset; flex: 1; display: flex; align-items: center; gap: 12px; min-height: var(--h); cursor: default; }
    button.model-pick { cursor: pointer; }
    .radio { width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--dim); flex: none; }
    .model.active .radio { border-color: var(--accent); background: radial-gradient(var(--accent) 40%, transparent 45%); }
    .model-text { display: flex; flex-direction: column; min-width: 0; }
    .model-title { font-weight: 500; }
    .model-note { font-size: 13px; color: var(--dim); letter-spacing: 0; }
    .model-side { display: flex; align-items: center; gap: 4px; }
    .model-state { font-size: 13px; color: var(--dim); padding: 0 4px; letter-spacing: 0; }
    button.icon { min-height: var(--h-sm); min-width: var(--h-sm); padding: 0 8px; background: transparent; color: var(--dim); display: inline-flex; align-items: center; justify-content: center; font-size: 14px; }
    button.icon.armed { background: var(--red); color: #fff; padding: 0 12px; }
    .model-state.ok { color: var(--text); }
    .bar-progress { grid-column: 1 / -1; height: 6px; margin: 0 8px 8px 0; background: var(--field); border-radius: 3px; overflow: hidden; }
    .seg-wrap { display: flex; flex-direction: column; gap: 8px; margin: 8px 0 16px; }
    .seg-label { font-size: 11px; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; color: var(--dim); }
    .seg { display: flex; gap: 4px; padding: 4px; background: var(--field); border-radius: var(--r); }
    .seg button { flex: 1; min-height: var(--h-sm); padding: 0 8px; background: transparent; color: var(--dim); font-size: 14px; }
    .seg button.on { background: var(--accent); color: var(--on-accent); }
    .find { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
    .find h3 { margin: 0; font-size: 11px; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; color: var(--dim); }
    .find input { flex: 1; min-width: 0; height: var(--h); padding: 0 16px; border-radius: var(--r); border: 0; background: var(--field); color: var(--text); font: inherit; letter-spacing: 0; text-transform: none; }
    .find input::placeholder { color: rgba(255,255,255,0.35); }
    .find input:focus { outline: 2px solid var(--accent); outline-offset: 0; }
    .found { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: var(--h); padding: 4px 4px 4px 16px; background: var(--surface); border-radius: var(--r); margin-bottom: 8px; }
    .welcome { margin-bottom: 16px; display: flex; flex-direction: column; gap: 8px; }
    .welcome h3 { margin: 0; font-size: 18px; font-weight: 500; }
    .welcome .sub { margin: 0 0 4px; }
    .welcome-card { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; text-align: left; padding: 12px 16px; background: var(--surface); color: var(--text); border: 1px solid var(--line); }
    .found-name { min-width: 0; overflow-wrap: anywhere; font-size: 14px; }
    button:disabled { opacity: 0.5; }
    .bar-fill { height: 100%; background: var(--accent); border-radius: 3px; transition: width 0.2s; }
  `
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
}
