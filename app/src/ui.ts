import { generateSecret, secretOk } from './crypto'
import { LANG_NAMES, langLabel, parseRepo } from './asr/modelStore'
import { errText } from './util'

export type Status = 'connecting' | 'listening' | 'paused' | 'error'

let titleEl: HTMLElement
let statusEl: HTMLElement
let feedEl: HTMLElement
let joinEl: HTMLFormElement
let leaveEl: HTMLButtonElement
let footerEl: HTMLElement
let sheetEl: HTMLDialogElement

const HINT = 'Messages are encrypted: only people with this secret can read them. Share it only with your group.'

const ICON_TRASH =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 9Z"/></svg>'

const ICON_MIC =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1A7 7 0 0 0 19 12h-2Z"/></svg>'

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="app">
      <header class="bar">
        <div class="titles">
          <h1 id="title">Walkie</h1>
          <div id="status" class="status" role="status" hidden></div>
        </div>
        <div class="actions">
          <button id="speechBtn" type="button" class="chip" aria-haspopup="dialog" aria-label="Speech recognition settings">${ICON_MIC}<span id="speechChip">…</span></button>
          <button id="leave" type="button" class="ghost" hidden>Leave</button>
        </div>
      </header>

      <form id="joinForm" class="card join">
        <label for="room">Room secret</label>
        <div class="join-row">
          <input id="room" placeholder="K7M2-QX9R-ABCD-1234" required minlength="12" maxlength="64" enterkeyhint="go" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off">
          <button type="submit">Join</button>
        </div>
        <button id="newRoom" type="button" class="ghost">Create a new room</button>
        <label for="server">Server <span class="opt">(optional)</span></label>
        <input id="server" class="plain" placeholder="this host · 192.168.1.5:8766 · wss://example.com" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
        <label for="key">Access key <span class="opt">(optional)</span></label>
        <input id="key" class="plain" placeholder="only if the server asks for one" maxlength="64" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
        <p id="hint" class="hint">${HINT}</p>
      </form>

      <section id="feed" class="feed" hidden></section>
      <p id="footer" class="foot" hidden>Tap the glasses to record, tap again to send · double-tap to exit</p>

      <dialog id="sheet" class="sheet" aria-labelledby="sheetTitle" tabindex="-1">
        <div class="sheet-head">
          <h2 id="sheetTitle">Speech recognition</h2>
          <button id="sheetClose" type="button" class="ghost small">Done</button>
        </div>
        <p class="sub">Recognition runs on this phone, offline. A model is downloaded once.</p>
        <div id="speechRows" class="models"></div>
        <div id="whisperLang" class="seg-wrap" hidden>
          <span class="seg-label">Whisper language</span>
          <div class="seg" role="radiogroup" aria-label="Whisper language">
            <button type="button" role="radio" data-lang="">Auto</button>
            <button type="button" role="radio" data-lang="ru">Русский</button>
            <button type="button" role="radio" data-lang="en">English</button>
          </div>
        </div>
        <p id="speechNote" class="hint"></p>
        <form id="findForm" class="find">
          <h3>Add a model</h3>
          <div class="join-row">
            <input id="findQ" type="search" placeholder="Search, or paste a Hugging Face link" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
            <button type="submit" class="ghost">Search</button>
          </div>
          <div id="findRows"></div>
          <p id="findNote" class="hint">Models come from Hugging Face (sherpa-onnx format) and need internet.</p>
        </form>
      </dialog>
    </main>
  `
  titleEl = app.querySelector('#title')!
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
  // A tap on the backdrop closes the sheet. The dialog's own padding is the dialog element too, so the target
  // alone cannot tell them apart: only a click outside its box counts.
  sheetEl.addEventListener('click', e => {
    if (e.target !== sheetEl) return
    const r = sheetEl.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) sheetEl.close()
  })
  injectStyles()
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
  titleEl.textContent = code || 'Walkie'
  titleEl.classList.toggle('code', inRoom)
  joinEl.hidden = inRoom
  leaveEl.hidden = !inRoom
  feedEl.hidden = !inRoom
  statusEl.hidden = !inRoom
  footerEl.hidden = !inRoom
  if (inRoom) joinEl.querySelector<HTMLInputElement>('#room')!.blur()
}

/** Error shown on the join screen (the status line only exists inside a room). '' restores the hint. */
export function setNotice(text: string) {
  const h = document.querySelector<HTMLElement>('#hint')!
  h.textContent = text || HINT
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
  download(id: string): void
  remove(id: string): void
  cancel(id: string): void
  setLang(lang: string): void
  search(q: string): Promise<{ repo: string; added: boolean }[]>
  add(repo: string): Promise<void>
}
let speechHandler: SpeechHandler = {
  select() {},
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
export function setSpeech(rows: SpeechRow[], activeId: string, note: string, whisperLang: string | null) {
  const current = rows.find(r => r.id === activeId)
  document.querySelector('#speechChip')!.textContent = current ? langLabel(current) : '…'
  document.querySelector('#speechBtn')!.classList.toggle('attn', !!current && !current.installed)
  // first run: the chosen model is not on the phone yet, so open the picker once
  if (current && !current.installed && !sheetOpened && !sheetEl.open) {
    sheetOpened = true
    openSheet()
  }
  const list = document.querySelector('#speechRows')!
  list.replaceChildren()
  const langs = [...new Set(rows.map(r => r.lang))]
  for (const lang of langs) {
    const group = el('section', 'group')
    group.append(el('h3', '', LANG_NAMES[lang] ?? lang.toUpperCase()))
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
const progressText = (frac: number, bytes: number) => `Downloading ${mb(frac * bytes)} of ${mb(bytes)} MB`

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
  const note = r.progress === null ? `${r.note} · ${mb(r.bytes)} MB${r.bytes > 150e6 ? ' · uses lots of RAM' : ''}` : progressText(r.progress, r.bytes)
  text.append(el('span', 'model-title', r.title), el('span', 'model-note', note))
  body.append(el('span', 'radio'), text)
  row.append(body)
  const side = el('div', 'model-side')
  row.append(side)
  if (r.progress !== null) {
    const stop = el('button', 'ghost small', 'Cancel') as HTMLButtonElement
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
    const b = el('button', 'small', 'Download') as HTMLButtonElement
    b.type = 'button'
    b.onclick = () => speechHandler.download(r.id)
    side.append(b)
  } else {
    side.append(el('span', isActive ? 'model-state ok' : 'model-state', isActive ? 'In use' : 'Ready'))
    // a trash icon; the first tap arms it ("Delete?"), the second deletes, so a slip does not throw away a download
    const del = el('button', 'icon') as HTMLButtonElement
    del.type = 'button'
    del.innerHTML = ICON_TRASH
    del.setAttribute('aria-label', `Delete ${r.title}`)
    del.onclick = () => {
      if (del.classList.contains('armed')) return speechHandler.remove(r.id)
      del.classList.add('armed')
      del.replaceChildren('Delete?')
      window.setTimeout(() => (del.classList.remove('armed'), (del.innerHTML = ICON_TRASH)), 3000)
    }
    side.append(del)
  }
  return row
}

// ---- finding more models ---------------------------------------------------------------------

let finding = false
async function find() {
  const q = document.querySelector<HTMLInputElement>('#findQ')!.value.trim()
  const rows = document.querySelector('#findRows')!
  const note = document.querySelector<HTMLElement>('#findNote')!
  const say = (t: string, err = false) => ((note.textContent = t), note.classList.toggle('err', err))
  if (!q || finding) return
  finding = true
  rows.replaceChildren()
  say('Searching…')
  try {
    // "owner/name" or a link: add that repo directly, no search
    const isLink = /[/]/.test(q)
    const repo = isLink ? parseRepo(q) : null
    if (isLink && !repo) {
      say('Not a Hugging Face repo: use owner/name or a huggingface.co link.', true)
    } else if (repo) {
      await speechHandler.add(repo)
      say('Added: see the list above.')
    } else {
      const found = await speechHandler.search(q)
      say(found.length ? '' : 'Nothing found.')
      for (const f of found) {
        const row = el('div', 'found')
        row.append(el('span', 'found-name', f.repo))
        const b = el('button', 'ghost small', f.added ? 'Added' : 'Add') as HTMLButtonElement
        b.type = 'button'
        b.disabled = f.added
        b.onclick = async () => {
          b.disabled = true
          b.textContent = '…'
          try {
            await speechHandler.add(f.repo)
            b.textContent = 'Added'
          } catch (err) {
            b.disabled = false
            b.textContent = 'Add'
            say(`${f.repo}: ${errText(err)}`, true)
          }
        }
        row.append(b)
        rows.append(row)
      }
    }
  } catch (err) {
    say(errText(err), true)
  }
  finding = false
}

// ---- feed ----------------------------------------------------------------------------------

export function setFeed(msgs: { uid: number; name: string; text: string; ts: number }[], myUid: number) {
  const stick = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 40
  feedEl.replaceChildren()
  if (!msgs.length) feedEl.append(el('div', 'empty', 'No messages yet.\nTap the glasses to talk.'))
  let prev: (typeof msgs)[number] | undefined
  for (const m of msgs) {
    const mine = m.uid === myUid
    const sameAuthor = prev && prev.uid === m.uid && prev.name === m.name && m.ts - prev.ts < 120
    const box = el('div', `msg${mine ? ' mine' : ''}${sameAuthor ? ' cont' : ''}`)
    if (!sameAuthor) {
      const who = el('div', 'who')
      who.append(el('span', '', mine ? 'You' : m.name), el('time', '', clock(m.ts)))
      box.append(who)
    }
    box.append(el('div', 'txt', m.text))
    feedEl.append(box)
    prev = m
  }
  if (stick) feedEl.scrollTop = feedEl.scrollHeight
}

const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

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

    .bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: var(--h); }
    .titles { min-width: 0; }
    h1 { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: -0.02em; }
    h1.code { font-size: 18px; letter-spacing: 0.06em; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .actions { display: flex; align-items: center; gap: 8px; }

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
    .found-name { min-width: 0; overflow-wrap: anywhere; font-size: 14px; }
    button:disabled { opacity: 0.5; }
    .bar-fill { height: 100%; background: var(--accent); border-radius: 3px; transition: width 0.2s; }
  `
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
}
