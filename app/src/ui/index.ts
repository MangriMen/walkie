import { MIN_SECRET, formatSecret, generateSecret, secretOk } from '../room/crypto'
import { closeOnBackdrop, keepFieldVisible, holdTooltips, trackViewport } from './dom'
import { logText } from '../shared/log'
import { injectStyles } from './styles'
import { ICON_CLOSE, SHEET_HTML, mountModels } from './models'
import { getAlertPref, setAlertPref } from '../shared/alert'
import { t, onI18n, getLangPref, setLangPref, getClockPref, setClockPref, type LangPref, type ClockPref } from '../shared/i18n'
import type { JoinForm } from '../shared/types'
import type { PhoneStatus } from '../state/status'

// The page's UI surface is this module: the feed and the speech model dialog live in their own files.
export { setFeed } from './feed'
export { setSpeech, setProgress, setSpeechHandler } from './models'

type Status = 'connecting' | 'listening' | 'paused' | 'error'

let barEl: HTMLElement
let codeEl: HTMLElement
let qrEl: HTMLElement
let sayEl: HTMLFormElement
let statusEl: HTMLElement
let feedEl: HTMLElement
let joinEl: HTMLFormElement

// What the form buttons do; set by the app (the forms already refuse a native submit, which would reload the page, before that).
let joinHandler: (code: string, form: JoinForm) => void = () => {}
let leaveHandler = () => {}
let sayHandler: (text: string) => boolean = () => false

const ICON_MENU =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3 5h18v2H3V5Zm0 6h18v2H3v-2Zm0 6h18v2H3v-2Z"/></svg>'

const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`
const ICON_COPY = svg(
  'M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1Zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Zm0 16H8V7h11v14Z',
)
const ICON_CHECK = svg('M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z')
const ICON_QR = svg(
  'M3 3h8v8H3V3Zm2 2v4h4V5H5Zm8-2h8v8h-8V3Zm2 2v4h4V5h-4ZM3 13h8v8H3v-8Zm2 2v4h4v-4H5Zm8-2h3v3h-3v-3Zm5 0h3v3h-3v-3Zm-5 5h3v3h-3v-3Zm5 0h3v3h-3v-3Z',
)

const ICON_SEND = svg('M11 20V7.8l-5.6 5.6L4 12l8-8 8 8-1.4 1.4L13 7.8V20h-2Z')
const ICON_CAM = svg(
  'M9 3 7.2 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9Zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm0-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
)
const ICON_IMG = svg(
  'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v14h14V5H5Zm2 12 3.5-4.5 2.5 3 3.5-4.5L19 17H7Z',
)

const ICON_MIC =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1A7 7 0 0 0 19 12h-2Z"/></svg>'

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="app">
      <header id="bar" class="bar">
        <h1>Walkie</h1>
        <button id="copyCode" type="button" class="code-btn" hidden>
          <span id="roomCode" class="room-code"></span><span class="sr" data-i18n="copyCode"></span>
          <span class="code-ico">${ICON_COPY}</span>
        </button>
        <div class="actions">
          <button id="qrCode" type="button" class="tool" aria-haspopup="dialog" data-i18n-aria="showQr" hidden>${ICON_QR}</button>
          <button id="speechBtn" type="button" class="tool" aria-haspopup="dialog" data-i18n-aria="speechAria">${ICON_MIC}<span id="speechChip">…</span></button>
          <button id="settingsBtn" type="button" class="tool" aria-haspopup="dialog" data-i18n-aria="settingsAria">${ICON_MENU}</button>
        </div>
        <div id="roomStatus" class="status" hidden><i id="roomDot" class="dot"></i><span id="statusLine"><span id="status" role="status"></span><span id="roomCheck" class="check"></span></span></div>
      </header>

      <form id="joinForm" class="join">
        <label for="room" data-i18n="roomSecret"></label>
        <div class="combo code">
          <input id="room" placeholder="K7M2-QX9R-ABCD-1234" required minlength="${MIN_SECRET}" maxlength="64" enterkeyhint="go" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off">
          <button type="submit" data-i18n="join"></button>
        </div>
        <div class="scan">
          <button id="scanQr" type="button" hidden>${ICON_CAM}<span data-i18n="scanQr"></span></button>
          <button id="scanAlbum" type="button" hidden>${ICON_IMG}<span data-i18n="scanAlbum"></span></button>
        </div>
        <div class="or"><span data-i18n="or"></span></div>
        <button id="newRoom" type="button" class="new" data-i18n="newRoom"></button>
        <p id="hint" class="hint"></p>
        <details id="advanced" class="adv">
          <summary data-i18n="advanced"></summary>
          <label for="server"><span data-i18n="server"></span> <span class="opt" data-i18n="optional"></span></label>
          <input id="server" class="plain" data-i18n-ph="serverPh" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
          <label for="key"><span data-i18n="accessKey"></span> <span class="opt" data-i18n="optional"></span></label>
          <input id="key" class="plain" data-i18n-ph="keyPh" maxlength="64" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off">
        </details>
      </form>

      <section id="feed" class="feed" hidden></section>
      <form id="sayForm" class="combo" hidden>
        <input id="say" data-i18n-ph="sayPh" data-i18n-aria="sayAria" enterkeyhint="send" autocomplete="off" maxlength="2500">
        <button type="submit" class="sq" data-i18n-aria="sayBtn">${ICON_SEND}</button>
      </form>

      ${SHEET_HTML}

      <dialog id="qrSheet" class="sheet" aria-labelledby="qrTitle" tabindex="-1"><div class="sheet-body">
        <div class="sheet-head">
          <h2 id="qrTitle" data-i18n="qrTitle"></h2>
          <button id="qrClose" type="button" class="tool" data-i18n-aria="close">${ICON_CLOSE}</button>
        </div>
        <div id="qrBox" class="qr" role="img" data-i18n-aria="qrAria"></div>
        <p class="qr-code" id="qrText"></p>
        <p class="sub qr-check"><span id="qrCheck"></span> <span data-i18n="checkExplain"></span></p>
      </div>
      </dialog>

      <dialog id="settings" class="sheet" aria-labelledby="settingsTitle" tabindex="-1"><div class="sheet-body">
        <div class="sheet-head">
          <h2 id="settingsTitle" data-i18n="settings"></h2>
          <button id="settingsClose" type="button" class="tool" data-i18n-aria="close">${ICON_CLOSE}</button>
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
        <div class="seg-wrap">
          <span class="seg-label" data-i18n="hiddenAlert"></span>
          <div class="seg" id="alertSeg" role="radiogroup" data-i18n-aria="hiddenAlert">
            <button type="button" role="radio" data-v="on" data-i18n="on"></button>
            <button type="button" role="radio" data-v="off" data-i18n="off"></button>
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
        </details>
        <button id="leaveSettings" type="button" class="danger-row" data-i18n="leaveRoom" hidden></button></div>
      </dialog>
    </main>
  `
  barEl = app.querySelector('#bar')!
  codeEl = app.querySelector('#roomCode')!
  sayEl = app.querySelector('#sayForm')!
  statusEl = app.querySelector('#status')!
  feedEl = app.querySelector('#feed')!
  joinEl = app.querySelector('#joinForm')!
  mountModels(app)
  keepFieldVisible(joinEl)
  joinEl.onsubmit = e => {
    e.preventDefault()
    const code = joinEl.querySelector<HTMLInputElement>('#room')!.value.trim()
    if (secretOk(code)) join(code)
    else setNotice(t('secretShort')) // minlength counts the characters as typed, dashes and spaces included
  }
  // A typed or pasted code gets its dashes by itself (with or without them typed); the caret stays after the same letter.
  const secretField = joinEl.querySelector<HTMLInputElement>('#room')!
  secretField.addEventListener('input', () => {
    const v = secretField.value
    const f = formatSecret(v)
    if (f === v) return
    const before = v.slice(0, secretField.selectionStart ?? v.length).replace(/-/g, '').length
    secretField.value = f
    let n = 0
    let pos = 0
    while (pos < f.length && n < before) if (f[pos++] !== '-') n++
    secretField.setSelectionRange(pos, pos)
  })
  // 16 random characters = 80 bits: the room id and the key are derived from it, so it must not be guessable
  joinEl.querySelector<HTMLButtonElement>('#newRoom')!.onclick = () => join(generateSecret())
  app.querySelector<HTMLButtonElement>('#leaveSettings')!.onclick = () => {
    app.querySelector<HTMLDialogElement>('#settings')!.close()
    leaveHandler()
  }
  const copyCode = async (btn: HTMLButtonElement) => {
    const done = await copyText(codeEl.textContent ?? '', () => getSelection()?.selectAllChildren(codeEl))
    if (done) confirmCopied(btn)
  }
  const copyBtn = app.querySelector<HTMLButtonElement>('#copyCode')!
  copyBtn.onclick = () => void copyCode(copyBtn)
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
    fillCheck(app.querySelector<HTMLElement>('#qrCheck')!, checkCode)
    app.querySelector('#qrCheck')!.append(':')
    qrSheet.showModal()
    qrSheet.focus()
  }
  const sayInput = sayEl.querySelector<HTMLInputElement>('#say')!
  // Send is quiet while there is nothing but spaces (:placeholder-shown would count them as text)
  const markEmpty = () => sayEl.classList.toggle('blank', !sayInput.value.trim())
  sayInput.addEventListener('input', markEmpty)
  markEmpty()
  sayEl.onsubmit = e => {
    e.preventDefault()
    const text = sayInput.value.trim()
    if (text && sayHandler(text)) {
      sayInput.value = ''
      markEmpty()
    }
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
  app.querySelectorAll<HTMLButtonElement>('#alertSeg button').forEach(
    b =>
      (b.onclick = () => {
        setAlertPref(b.dataset.v === 'on')
        applyStatic()
      }),
  )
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
    ['#alertSeg', getAlertPref() ? 'on' : 'off'],
  ] as const)
    document.querySelectorAll<HTMLElement>(`${id} button`).forEach(b => {
      b.classList.toggle('on', b.dataset.v === now)
      b.setAttribute('aria-checked', String(b.dataset.v === now))
    })
}

/** The relay address typed on the join screen ('' = the default one). */
const getServer = () => document.querySelector<HTMLInputElement>('#server')!.value.trim()
const setServer = (v: string) => {
  document.querySelector<HTMLInputElement>('#server')!.value = v
  if (v) openAdvanced()
}
/** The relay access key typed on the join screen ('' = none). */
const getKey = () => document.querySelector<HTMLInputElement>('#key')!.value.trim()
const setKey = (v: string) => {
  document.querySelector<HTMLInputElement>('#key')!.value = v
  if (v) openAdvanced()
}
/** A saved server or key is part of what the user may need to fix: do not keep it folded away. */
const openAdvanced = () => void (document.querySelector<HTMLDetailsElement>('#advanced')!.open = true)

/** The join form as typed now. */
const joinForm = (): JoinForm => ({ server: getServer(), key: getKey() })

/** Joins the room `code` with the server and the key typed in the join form. */
const join = (code: string) => joinHandler(code, joinForm())

/** Fills in a saved server and key, unless the user is already typing one; returns the form as it is now. */
export function fillJoinForm(saved: JoinForm): JoinForm {
  if (!getServer()) setServer(saved.server)
  if (!getKey()) setKey(saved.key)
  return joinForm()
}

export function setRoomHandler(onJoin: (code: string, form: JoinForm) => void, onLeave: () => void) {
  joinHandler = onJoin
  leaveHandler = onLeave
}

/**
 * The code in the header: a generated secret is four groups on one line; the dashes stay in the text but take no room
 * (copying and the QR still get the whole secret). Any other secret just wraps.
 */
let lastCode = ''
function showCode(code: string) {
  if (code) lastCode = code
  codeEl.replaceChildren()
  const groups = /^[^-\s]+(-[^-\s]+){3}$/.test(code) ? code.split('-') : null
  codeEl.classList.toggle('plain', !groups)
  if (!groups) return void (codeEl.textContent = code)
  for (const [i, g] of groups.entries()) {
    if (i) {
      const sep = Object.assign(document.createElement('span'), { className: 'sep', textContent: '-' })
      sep.setAttribute('aria-hidden', 'true')
      codeEl.append(sep)
    }
    codeEl.append(Object.assign(document.createElement('span'), { className: 'g', textContent: g }))
  }
}

/** Outside a room (code = '') the name and the join form are shown; inside, the room code and the status in the bar, and the feed. */
export function setRoomView(code: string) {
  const inRoom = !!code
  showCode(formatSecret(code))
  if (!inRoom) qrEl.closest('dialog')?.close() // the code of a room that was left must not stay on the screen
  barEl.classList.toggle('in-room', inRoom)
  joinEl.hidden = inRoom
  barEl.querySelector<HTMLElement>('h1')!.hidden = inRoom
  for (const id of ['#copyCode', '#qrCode', '#roomStatus']) barEl.querySelector<HTMLElement>(id)!.hidden = !inRoom
  for (const e of [feedEl, sayEl]) e.hidden = !inRoom
  app().querySelector<HTMLElement>('#leaveSettings')!.hidden = !inRoom
  const field = joinEl.querySelector<HTMLInputElement>('#room')!
  if (inRoom) field.blur()
  else if (lastCode) field.value = lastCode // left by mistake before sharing it: the secret is not lost
}
const app = () => document.querySelector<HTMLElement>('#app')!

/**
 * "Scan QR" and "From photo" on the join screen: camera() takes a photo, album() lets the user pick one; each returns the room secret in the picture, null (no secret found: the notice says so) or
 * undefined (the user cancelled: nothing is said). A found secret is put in the field and the room is joined at once.
 */
export function setScanHandlers(
  camera: () => Promise<string | null | undefined>,
  album: () => Promise<string | null | undefined>,
) {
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
          join(secret)
        } else if (secret === null) setNotice(t('scanNone'))
      } catch (e) {
        console.warn('scan failed', e)
      } finally {
        btn.disabled = false
      }
    }
  }
}

/** The button says "Copied" for a moment (the code button shows a check mark instead of its icon). */
function confirmCopied(btn: HTMLButtonElement) {
  if (btn.dataset.copied) return // a second tap while "copied" shows must not save the swapped content as the original
  btn.dataset.copied = '1'
  const icon = btn.querySelector<HTMLElement>('.code-ico')
  const before = (icon ?? btn).innerHTML
  if (icon) icon.innerHTML = ICON_CHECK
  else btn.textContent = t('copied')
  setTimeout(() => {
    ;(icon ?? btn).innerHTML = before
    delete btn.dataset.copied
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
    // the selection is not always the text as it is (the room code is drawn in two lines): the clipboard gets the text itself
    const own = (e: ClipboardEvent) => {
      e.clipboardData?.setData('text/plain', text)
      e.preventDefault()
    }
    document.addEventListener('copy', own, { once: true })
    try {
      const done = document.execCommand('copy')
      if (done) {
        getSelection()?.removeAllRanges() // copied: no need to leave the text highlighted
        ;(document.activeElement as HTMLElement | null)?.blur()
      }
      return done
    } catch {
      document.removeEventListener('copy', own)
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

/** The dot shows the state (kind); the line under the bar: why (text), then the check code. */
export function setStatus(kind: Status, text: string, check = '') {
  barEl.dataset.kind = kind
  checkCode = check
  if (statusEl.textContent !== text) statusEl.textContent = text
  fillCheck(document.querySelector<HTMLElement>('#roomCheck')!, check)
}
let checkCode = ''

/** The phone status line as state/status.ts words it: the notice under the join form, or the line in the room. */
export function drawStatus(p: PhoneStatus) {
  if (p.kind === 'notice') setNotice(p.text)
  else setStatus(p.dot, p.text, p.check)
}

/** "check TTJN" / "код TTJN": the word quiet, the code in white mono (the wording comes from the translation). */
function fillCheck(target: HTMLElement, code: string) {
  target.replaceChildren()
  if (!code) return
  const [before, after] = t('check', { code: '\u0001' }).split('\u0001')
  target.append(before, Object.assign(document.createElement('b'), { textContent: code }), after ?? '')
}
