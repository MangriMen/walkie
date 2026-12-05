export type Status = 'connecting' | 'listening' | 'paused' | 'error'

let titleEl: HTMLElement
let statusEl: HTMLElement
let feedEl: HTMLElement
let joinEl: HTMLFormElement
let leaveEl: HTMLButtonElement

export function mountUi() {
  const app = document.querySelector<HTMLDivElement>('#app')!
  app.innerHTML = `
    <main class="panel">
      <header>
        <div>
          <h1 id="title">Walkie</h1>
          <div id="status" class="status" role="status" hidden></div>
        </div>
        <button id="leave" type="button" class="secondary" hidden>Leave</button>
      </header>
      <form id="joinForm" class="join">
        <input id="room" placeholder="Room code" aria-label="Room code" required pattern="[A-Za-z0-9]{4,6}" maxlength="6" enterkeyhint="go" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off">
        <button type="submit">Join</button>
        <p id="hint" class="hint">4–6 letters or digits. Everyone with the same code hears each other.</p>
      </form>
      <section id="feed" class="feed" aria-live="polite" hidden></section>
      <footer id="footer" hidden>Tap to record, tap again to send · double-tap to exit</footer>
    </main>
  `
  titleEl = app.querySelector('#title')!
  statusEl = app.querySelector('#status')!
  feedEl = app.querySelector('#feed')!
  joinEl = app.querySelector('#joinForm')!
  leaveEl = app.querySelector('#leave')!
  injectStyles()
}

export function setRoomHandler(join: (code: string) => void, leave: () => void) {
  joinEl.onsubmit = e => {
    e.preventDefault()
    const code = joinEl.querySelector<HTMLInputElement>('#room')!.value.trim().toUpperCase()
    if (/^[A-Z0-9]{4,6}$/.test(code)) join(code)
  }
  leaveEl.onclick = leave
}

/** Outside a room (code = '') only the join form is shown; inside, the room header and feed. */
export function setRoomView(code: string) {
  const inRoom = !!code
  titleEl.textContent = code || 'Walkie'
  joinEl.hidden = inRoom
  leaveEl.hidden = !inRoom
  feedEl.hidden = !inRoom
  statusEl.hidden = !inRoom
  document.querySelector<HTMLElement>('#footer')!.hidden = !inRoom
  if (inRoom) joinEl.querySelector<HTMLInputElement>('#room')!.blur()
}

const HINT = '4–6 letters or digits. Everyone with the same code hears each other.'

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

export function setFeed(msgs: { uid: number; name: string; text: string }[], myUid: number) {
  const stick = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 40
  feedEl.replaceChildren()
  if (!msgs.length) feedEl.append(el('div', 'empty', 'No messages yet.\nTap the glasses to talk.'))
  for (const m of msgs) {
    const mine = m.uid === myUid
    const box = el('div', mine ? 'msg mine' : 'msg')
    box.append(el('div', 'who', mine ? 'You' : m.name), el('div', 'txt', m.text))
    feedEl.append(box)
  }
  if (stick) feedEl.scrollTop = feedEl.scrollHeight
}

function el(tag: string, cls: string, text = ''): HTMLElement {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}

function injectStyles() {
  // ER brand dark-theme surfaces: #232323 / #2E2E2E / #3E3E3E.
  // ER OS green (#3CFA44) + signal red (#FF453A) for state.
  const css = `
    :root { color-scheme: dark; }
    html, body { margin: 0; height: 100%; background: #232323; color: #E5E5E5;
      font: 16px/1.4 -apple-system, BlinkMacSystemFont, 'Helvetica Neue', system-ui, sans-serif;
      touch-action: manipulation; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
    #app { display: flex; height: 100%; }
    .panel { display: flex; flex-direction: column; gap: 16px;
      width: 100%; max-width: 640px; margin: 0 auto; padding: 24px; box-sizing: border-box; }
    [hidden] { display: none !important; }
    header { display: flex; align-items: center; justify-content: space-between; }
    h1 { font-size: 22px; font-weight: 600; margin: 0; letter-spacing: 0.04em; }
    .status { font-size: 13px; margin-top: 2px; }
    .status::before { content: '●'; margin-right: 6px; }
    .status-connecting { color: #A7A7A7; }
    .status-listening  { color: #E5E5E5; }
    .status-listening::before { color: #FF453A; animation: blink 1s infinite; }
    @keyframes blink { 50% { opacity: 0.25; } }
    .hint.err { color: #FF453A; }
    .status-paused     { color: #3CFA44; }
    .status-error      { color: #FF453A; }
    button { min-height: 44px; padding: 10px 16px; border-radius: 8px; border: 0; background: #3CFA44; color: #232323; font-size: 16px; font-weight: 600; }
    button.secondary { background: #3E3E3E; color: #E5E5E5; }
    .join { display: flex; flex-wrap: wrap; gap: 8px; }
    .join input { flex: 1; min-height: 44px; box-sizing: border-box; min-width: 0; padding: 10px; border-radius: 8px; border: 1px solid #3E3E3E;
      background: #2E2E2E; color: #E5E5E5; font-size: 16px; text-transform: uppercase; }
    .hint { flex-basis: 100%; margin: 4px 0 0; font-size: 13px; color: #A0A0A0; }
    .feed { flex: 1; overflow: auto; display: flex; flex-direction: column; gap: 8px;
      background: #2E2E2E; border: 1px solid #3E3E3E; border-radius: 12px; padding: 12px; min-height: 180px; }
    .empty { margin: auto; text-align: center; color: #A0A0A0; white-space: pre-line; }
    .msg { align-self: flex-start; max-width: 85%; background: #3E3E3E; border-radius: 12px; padding: 8px 12px; }
    .msg.mine { align-self: flex-end; background: rgba(60,250,68,0.15); }
    .who { font-size: 11px; color: #C0C0C0; }
    .txt { white-space: pre-wrap; word-break: break-word; }
    footer { font-size: 12px; color: #A0A0A0; text-align: center; margin-top: auto; }
  `
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
}
