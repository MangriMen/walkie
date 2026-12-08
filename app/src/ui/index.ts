import { MIN_SECRET, generateSecret, secretOk } from '../room/crypto'
import { closeOnBackdrop, holdTooltips, trackViewport } from './dom'
import { logText } from '../shared/log'
import { injectStyles } from './styles'
import { SHEET_HTML, mountModels } from './models'
import { t, onI18n, getLangPref, setLangPref, getClockPref, setClockPref, type LangPref, type ClockPref } from '../shared/i18n'

// The page's UI surface is this module: the feed and the speech model dialog live in their own files.
export { setFeed } from './feed'
export { setSpeech, setProgress, setSpeechHandler } from './models'

type Status = 'connecting' | 'listening' | 'paused' | 'error'

let roomEl: HTMLElement
let codeEl: HTMLElement
let qrEl: HTMLElement
let sayEl: HTMLFormElement
let statusEl: HTMLElement
let feedEl: HTMLElement
let joinEl: HTMLFormElement

// What the form buttons do; set by the app (the forms already refuse a native submit, which would reload the page, before that).
let joinHandler: (code: string) => void = () => {}
let leaveHandler = () => {}
let sayHandler: (text: string) => boolean = () => false

const ICON_MENU =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M3 5h18v2H3V5Zm0 6h18v2H3v-2Zm0 6h18v2H3v-2Z"/></svg>'

const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`
const ICON_COPY = svg(
  'M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1Zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Zm0 16H8V7h11v14Z',
)
const ICON_CHECK = svg('M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z')
const ICON_QR = svg(
  'M3 3h8v8H3V3Zm2 2v4h4V5H5Zm8-2h8v8h-8V3Zm2 2v4h4V5h-4ZM3 13h8v8H3v-8Zm2 2v4h4v-4H5Zm8-2h3v3h-3v-3Zm5 0h3v3h-3v-3Zm-5 5h3v3h-3v-3Zm5 0h3v3h-3v-3Z',
)
const ICON_LEAVE = svg(
  'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5v-2H5V6h5V4Zm6.6 3.6L15.2 9l2 2H9v2h8.2l-2 2 1.4 1.4L21 12l-4.4-4.4Z',
)

const ICON_MIC =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1A7 7 0 0 0 19 12h-2Z"/></svg>'

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="app">
      <header class="bar">
        <h1>Walkie</h1>
        <div class="actions">
          <button id="speechBtn" type="button" class="chip" aria-haspopup="dialog" data-i18n-aria="speechAria">${ICON_MIC}<span id="speechChip">…</span></button>
          <button id="settingsBtn" type="button" class="chip icon-chip" aria-haspopup="dialog" data-i18n-aria="settingsAria">${ICON_MENU}</button>
        </div>
      </header>

      <section id="roomCard" class="card room" hidden>
        <div class="room-top">
          <div id="roomCode" class="room-code"></div>
          <div class="room-actions">
            <button id="copyCode" type="button" class="icon-btn" data-i18n-aria="copy">${ICON_COPY}</button>
            <button id="qrCode" type="button" class="icon-btn" aria-haspopup="dialog" aria-label="QR">${ICON_QR}</button>
            <button id="leave" type="button" class="icon-btn" data-i18n-aria="leave">${ICON_LEAVE}</button>
          </div>
        </div>
        <div id="status" class="status" role="status"></div>
      </section>

      <form id="joinForm" class="card join">
        <label for="room" data-i18n="roomSecret"></label>
        <div class="join-row">
          <input id="room" placeholder="K7M2-QX9R-ABCD-1234" required minlength="${MIN_SECRET}" maxlength="64" enterkeyhint="go" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off">
          <button type="submit" data-i18n="join"></button>
        </div>
        <div class="join-actions">
          <button id="newRoom" type="button" class="ghost" data-i18n="newRoom"></button>
          <button id="scanQr" type="button" class="ghost" data-i18n="scanQr" hidden></button>
          <button id="scanAlbum" type="button" class="ghost" data-i18n="scanAlbum" hidden></button>
        </div>
        <details id="advanced" class="adv">
          <summary data-i18n="advanced"></summary>
          <label for="server"><span data-i18n="server"></span> <span class="opt" data-i18n="optional"></span></label>
          <input id="server" class="plain" data-i18n-ph="serverPh" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
          <label for="key"><span data-i18n="accessKey"></span> <span class="opt" data-i18n="optional"></span></label>
          <input id="key" class="plain" data-i18n-ph="keyPh" maxlength="64" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
        </details>
        <p id="hint" class="hint"></p>
      </form>

      <section id="feed" class="feed" hidden></section>
      <form id="sayForm" class="say" hidden>
        <input id="say" data-i18n-ph="sayPh" data-i18n-aria="sayAria" enterkeyhint="send" autocomplete="off" maxlength="2500">
        <button type="submit" data-i18n="sayBtn"></button>
      </form>

      ${SHEET_HTML}

      <dialog id="qrSheet" class="sheet" aria-labelledby="qrTitle" tabindex="-1"><div class="sheet-body">
        <div class="sheet-head">
          <h2 id="qrTitle" data-i18n="qrTitle"></h2>
          <button id="qrClose" type="button" class="ghost small" data-i18n="done"></button>
        </div>
        <div id="qrBox" class="qr" role="img" data-i18n-aria="qrAria"></div>
        <p class="sub qr-code" id="qrText"></p></div>
      </dialog>

      <dialog id="settings" class="sheet" aria-labelledby="settingsTitle" tabindex="-1"><div class="sheet-body">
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
        <details id="logBox" class="adv">
          <summary data-i18n="logTitle"></summary>
          <p class="sub" data-i18n="logHint"></p>
          <textarea id="logText" readonly rows="8" spellcheck="false" data-i18n-aria="logTitle"></textarea>
          <div class="room-share">
            <button id="logCopy" type="button" class="ghost small" data-i18n="copy"></button>
            <button id="logSelect" type="button" class="ghost small" data-i18n="selectAll"></button>
          </div>
        </details></div>
      </dialog>
    </main>
  `
  roomEl = app.querySelector('#roomCard')!
  codeEl = app.querySelector('#roomCode')!
  sayEl = app.querySelector('#sayForm')!
  statusEl = app.querySelector('#status')!
  feedEl = app.querySelector('#feed')!
  joinEl = app.querySelector('#joinForm')!
  mountModels(app)
  joinEl.onsubmit = e => {
    e.preventDefault()
    const code = joinEl.querySelector<HTMLInputElement>('#room')!.value.trim()
    if (secretOk(code)) joinHandler(code)
    else setNotice(t('secretShort')) // minlength counts the characters as typed, dashes and spaces included
  }
  // 16 random characters = 80 bits: the room id and the key are derived from it, so it must not be guessable
  joinEl.querySelector<HTMLButtonElement>('#newRoom')!.onclick = () => joinHandler(generateSecret())
  app.querySelector<HTMLButtonElement>('#leave')!.onclick = () => leaveHandler()
  const copyBtn = app.querySelector<HTMLButtonElement>('#copyCode')!
  copyBtn.onclick = async () => {
    const done = await copyText(codeEl.textContent ?? '', () => getSelection()?.selectAllChildren(codeEl))
    if (done) confirmCopied(copyBtn)
  }
  // The code as a QR image for a friend standing next to you: their camera app reads it as text to paste into Join.
  // Drawn here, on the phone (the secret never goes to a QR service); the encoder loads only when the button is tapped.
  const qrBtn = app.querySelector<HTMLButtonElement>('#qrCode')!
  const qrSheet = app.querySelector<HTMLDialogElement>('#qrSheet')!
  qrEl = app.querySelector<HTMLElement>('#qrBox')!
  app.querySelector<HTMLButtonElement>('#qrClose')!.onclick = () => qrSheet.close()
  closeOnBackdrop(qrSheet)
  qrBtn.onclick = async () => {
    const code = codeEl.textContent ?? ''
    const { default: qrcode } = await import('qrcode-generator')
    const qr = qrcode(0, 'M')
    qr.addData(code)
    qr.make()
    qrEl.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true })
    app.querySelector('#qrText')!.textContent = code
    qrSheet.showModal()
    qrSheet.focus()
  }
  const sayInput = sayEl.querySelector<HTMLInputElement>('#say')!
  sayEl.onsubmit = e => {
    e.preventDefault()
    const text = sayInput.value.trim()
    if (text && sayHandler(text)) sayInput.value = ''
    sayInput.focus() // keeps the keyboard up for the next message
  }
  const settingsEl = app.querySelector<HTMLDialogElement>('#settings')!
  app.querySelector<HTMLButtonElement>('#settingsBtn')!.onclick = () => (settingsEl.showModal(), settingsEl.focus())
  app.querySelector<HTMLButtonElement>('#settingsClose')!.onclick = () => settingsEl.close()
  closeOnBackdrop(settingsEl)
  const logBox = app.querySelector<HTMLDetailsElement>('#logBox')!
  const logArea = app.querySelector<HTMLTextAreaElement>('#logText')!
  const fillLog = () => {
    logArea.value = logText()
    logArea.scrollTop = logArea.scrollHeight // the newest lines
  }
  logBox.ontoggle = () => logBox.open && fillLog()
  const logCopy = app.querySelector<HTMLButtonElement>('#logCopy')!
  logCopy.onclick = async () => {
    fillLog()
    if (await copyText(logArea.value, () => logArea.select())) confirmCopied(logCopy)
  }
  app.querySelector<HTMLButtonElement>('#logSelect')!.onclick = () => {
    fillLog()
    logArea.focus()
    logArea.select()
    logArea.setSelectionRange(0, logArea.value.length) // iOS needs the explicit range
  }
  app
    .querySelectorAll<HTMLButtonElement>('#langSeg button')
    .forEach(b => (b.onclick = () => setLangPref(b.dataset.v as LangPref)))
  app
    .querySelectorAll<HTMLButtonElement>('#clockSeg button')
    .forEach(b => (b.onclick = () => setClockPref(b.dataset.v as ClockPref)))
  onI18n(applyStatic)
  applyStatic()
  injectStyles()
  trackViewport()
  holdTooltips(app)
}

/** Fills every element marked data-i18n / data-i18n-ph / data-i18n-aria, and the selected buttons of the settings. */
function applyStatic() {
  document.documentElement.lang = getLangPref() === 'auto' ? '' : getLangPref()
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(e => (e.textContent = t(e.dataset.i18n as never)))
  document
    .querySelectorAll<HTMLElement>('[data-i18n-ph]')
    .forEach(e => e.setAttribute('placeholder', t(e.dataset.i18nPh as never)))
  document
    .querySelectorAll<HTMLElement>('[data-i18n-aria]')
    .forEach(e => e.setAttribute('aria-label', t(e.dataset.i18nAria as never)))
  const hint = document.querySelector<HTMLElement>('#hint')
  if (hint && !hint.classList.contains('err')) hint.textContent = t('hint')
  for (const [id, now] of [
    ['#langSeg', getLangPref()],
    ['#clockSeg', getClockPref()],
  ] as const)
    document.querySelectorAll<HTMLElement>(`${id} button`).forEach(b => {
      b.classList.toggle('on', b.dataset.v === now)
      b.setAttribute('aria-checked', String(b.dataset.v === now))
    })
}

/** The relay address typed on the join screen ('' = the default one). */
export const getServer = () => document.querySelector<HTMLInputElement>('#server')!.value.trim()
export const setServer = (v: string) => {
  document.querySelector<HTMLInputElement>('#server')!.value = v
  if (v) openAdvanced()
}
/** The relay access key typed on the join screen ('' = none). */
export const getKey = () => document.querySelector<HTMLInputElement>('#key')!.value.trim()
export const setKey = (v: string) => {
  document.querySelector<HTMLInputElement>('#key')!.value = v
  if (v) openAdvanced()
}
/** A saved server or key is part of what the user may need to fix: do not keep it folded away. */
const openAdvanced = () => void (document.querySelector<HTMLDetailsElement>('#advanced')!.open = true)

export function setRoomHandler(join: (code: string) => void, leave: () => void) {
  joinHandler = join
  leaveHandler = leave
}

/** Outside a room (code = '') only the join form is shown; inside, the room header and feed. */
export function setRoomView(code: string) {
  const inRoom = !!code
  codeEl.textContent = code
  if (!inRoom) qrEl.closest('dialog')?.close() // the code of a room that was left must not stay on the screen
  joinEl.hidden = inRoom
  for (const e of [roomEl, feedEl, sayEl]) e.hidden = !inRoom
  if (inRoom) joinEl.querySelector<HTMLInputElement>('#room')!.blur()
}

/**
 * "Scan QR" and "From photo" on the join screen: camera() takes a photo, album() lets the user pick one; each and returns the room secret in it, or null (cancelled, nothing
 * found). A found secret is put in the field and the room is joined at once.
 */
export function setScanHandlers(camera: () => Promise<string | null>, album: () => Promise<string | null>) {
  for (const [id, scan] of [
    ['#scanQr', camera],
    ['#scanAlbum', album],
  ] as const) {
    const btn = document.querySelector<HTMLButtonElement>(id)!
    btn.hidden = false
    btn.onclick = async () => {
      btn.disabled = true
      try {
        const secret = await scan()
        if (secret) {
          document.querySelector<HTMLInputElement>('#room')!.value = secret
          setNotice('')
          joinHandler(secret)
        } else setNotice(t('scanNone'))
      } catch (e) {
        console.warn('scan failed', e)
      } finally {
        btn.disabled = false
      }
    }
  }
}

/** The button says "Copied" for a moment (an icon button shows a check mark). */
function confirmCopied(btn: HTMLButtonElement) {
  const before = btn.innerHTML
  const text = btn.classList.contains('icon-btn') ? null : btn.textContent
  if (text === null) btn.innerHTML = ICON_CHECK
  else btn.textContent = t('copied')
  btn.setAttribute('aria-label', t('copied'))
  setTimeout(() => {
    if (text === null) btn.innerHTML = before
    else btn.textContent = t('copy')
    btn.removeAttribute('aria-label')
    if (text === null) btn.setAttribute('aria-label', t('copy'))
  }, 1500)
}

/**
 * Puts the text on the clipboard. The async clipboard needs a secure context; without one (a dev server on the local
 * network) the text is selected with select() and copied by the old way. False: nothing was copied, but the text stays
 * selected, so the reader can copy it by hand.
 */
async function copyText(text: string, select: () => void): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    select()
    try {
      const done = document.execCommand('copy')
      if (done) {
        getSelection()?.removeAllRanges() // copied: no need to leave the text highlighted
        ;(document.activeElement as HTMLElement | null)?.blur()
      }
      return done
    } catch {
      return false
    }
  }
}

/** Puts a refused message back in the typed field, unless something new was typed meanwhile. */
export function restoreTyped(text: string) {
  const input = document.querySelector<HTMLInputElement>('#say')
  if (input && !input.value) input.value = text
}

/** The typed message: say() returns false when it could not be sent (the text stays in the field). */
export function setSayHandler(say: (text: string) => boolean) {
  sayHandler = say
}

/** Error shown on the join screen (the status line only exists inside a room). '' restores the hint. */
export function setNotice(text: string) {
  const h = document.querySelector<HTMLElement>('#hint')!
  h.textContent = text || t('hint')
  h.classList.toggle('err', !!text)
  if (text && (getServer() || getKey())) openAdvanced() // the problem may be the server or the key typed there
}

export function setStatus(kind: Status, text: string) {
  statusEl.className = `status status-${kind}`
  statusEl.textContent = text
}
