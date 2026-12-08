// The phone page styles, injected once. Even Hub phone-side tokens (see design-guidelines).
export function injectStyles() {
  const css = `
    /* Even Hub phone-side tokens (design-guidelines): dark palette, yellow accent, 4/8 px grid. No glasses green here. */
    :root { color-scheme: dark; interpolate-size: allow-keywords; --bg:#111111; --surface:#1A1A1A; --field:rgba(255,255,255,0.08); --line:rgba(255,255,255,0.12);
      --text:#FFFFFF; --dim:#9A9A9A; --accent:#FEF991; --on-accent:#232323; --red:#FF453A;
      --field-2:rgba(255,255,255,0.12); --field-focus:rgba(255,255,255,0.14); --mono: ui-monospace, 'SF Mono', Menlo, 'Roboto Mono', monospace;
      --r:12px; --h:48px; --h-sm:48px; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text);
      font: 400 16px/1.4 'FK Grotesk Neue', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', system-ui, sans-serif; letter-spacing: -0.01em;
      touch-action: manipulation; -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
    html, body { overflow: hidden; }
    #app { height: 100%; }
    [hidden] { display: none !important; }
    /* --vvh / --vvt: the visible part of the screen (ui/dom.ts trackViewport), so the keyboard never covers the feed or the field */
    .app { display: flex; flex-direction: column; gap: 0; height: var(--vvh, 100%); transform: translateY(var(--vvt, 0px)); max-width: 640px; margin: 0 auto;
      padding: 4px 16px max(12px, env(safe-area-inset-bottom)); }

    /* The top bar. Outside a room: the name and the tools. In a room: the room code (tap = copy) and the tools, then the status;
       a hairline closes it. Tools are 48 px touch targets without a background of their own. */
    .bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 4px; margin: 0 -16px; padding: 0 2px 0 16px; }
    .bar.in-room { padding-bottom: 8px; border-bottom: 1px solid var(--line); }
    h1 { margin: 0; font-size: 20px; font-weight: 600; letter-spacing: -0.02em; }
    .actions { grid-column: 2; display: flex; align-items: center; }
    button.tool { position: relative; -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; min-width: 48px; min-height: 48px; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      background: transparent; color: var(--text); font-size: 14px; font-weight: 600; letter-spacing: 0.02em; }
    #speechBtn svg { color: var(--dim); }
    .tool.attn::after { content: ''; position: absolute; top: 10px; right: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--red); }
    .tip.below { transform: translate(-50%, 0); }
    .tip { position: fixed; z-index: 10; transform: translate(-50%, -100%); padding: 6px 10px; border-radius: 8px; background: #3a3a3a; color: var(--text); font-size: 13px; line-height: 1.2; white-space: nowrap; pointer-events: none; box-shadow: 0 2px 8px rgba(0,0,0,0.5); }
    button.code-btn { justify-self: start; padding-right: 8px; min-width: 0; overflow: hidden; min-height: 48px; padding: 0; display: flex; align-items: center; justify-content: flex-start; gap: 8px; background: transparent; color: var(--text); text-align: left; border-radius: 8px; -webkit-touch-callout: none; }
    .room-code { font: 600 clamp(14px, 4vw, 17px)/1 var(--mono); letter-spacing: 0.02em; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .room-code .sep { font-size: 0; }
    .room-code .sep + .g { margin-left: 0.7ch; }
    .room-code.plain { white-space: normal; overflow-wrap: anywhere; font-size: 14px; line-height: 1.2; }
    .code-ico { display: inline-flex; color: var(--dim); flex: none; }
    .code-ico svg { width: 16px; height: 16px; }
    @media (max-width: 400px) { .code-ico { display: none; } }
    .room-share { display: flex; gap: 8px; }
    .qr { width: min(100%, calc(100dvh - 360px), 520px); margin: 8px auto 16px; padding: 12px; box-sizing: border-box; border-radius: var(--r); background: #fff; line-height: 0; }
    .qr svg { width: 100%; height: auto; display: block; }
    .qr-code { margin: 0; text-align: center; white-space: nowrap; font: 600 clamp(15px, 5.2vw, 22px)/1.3 var(--mono); letter-spacing: 0.06em; color: var(--text); }
    .adv summary { display: flex; align-items: center; min-height: var(--h-sm); font-size: 13px; color: var(--dim); cursor: pointer; }
    .adv summary { gap: 8px; list-style: none; user-select: none; }
    .adv summary::-webkit-details-marker { display: none; }
    .adv summary::before { content: ''; width: 6px; height: 6px; margin: 0 4px 0 2px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); transition: transform 0.2s ease; }
    .adv[open] summary::before { transform: rotate(45deg); }
    .adv summary + * { margin-top: 0; padding-top: 12px; } /* padding, not margin: a margin would collapse out of the clipped content and jump at the end of the animation */
    .adv::details-content { block-size: 0; overflow: clip; transition: block-size 0.2s ease, content-visibility 0.2s allow-discrete; }
    .adv[open]::details-content { block-size: auto; }
    .adv input { display: block; width: 100%; box-sizing: border-box; margin-top: 8px; }
    .adv::details-content { margin-inline: -4px; padding-inline: 4px; } /* room for the focus ring: the box that animates open clips it */
    .adv[open]::details-content { padding-bottom: 4px; }
    .adv input + label { margin-top: 12px; }
    /* the log open: the sheet takes the whole screen and the text fills it, so the sheet itself does not scroll */
    .sheet-body:has(#logBox) { display: flex; flex-direction: column; justify-content: flex-end; transition: height 0.25s ease; }
    .sheet-body:has(#logBox[open]) { height: calc(100dvh - max(12px, env(safe-area-inset-top))); max-height: none; overflow: hidden; }
    .sheet-body:has(#logBox) > * { flex: none; }
    .sheet-body:has(#logBox[open]) > #logBox { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    #logBox::details-content { transition: none; }
    #logBox[open]::details-content { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    #logBox[open] textarea { flex: 1; height: auto; min-height: 0; }
    .adv textarea { display: block; width: 100%; height: clamp(140px, 30vh, 280px); margin: 0 0 8px; padding: 8px 12px; border: 0; border-radius: var(--r); background: var(--field); color: var(--text); font: 12px/1.4 ui-monospace, 'SF Mono', Menlo, monospace; resize: none;
      -webkit-user-select: text; user-select: text; -webkit-touch-callout: default; overscroll-behavior: contain; }

    /* the dot says the state; the line says why (when there is something to say), then the check code */
    .status { grid-column: 1 / -1; margin-top: -8px; display: flex; align-items: baseline; gap: 8px; min-height: 20px; padding-right: 14px; font-size: 13px; line-height: 20px; color: var(--dim); letter-spacing: 0; text-wrap: pretty; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dim); flex: none; align-self: center; }
    #statusLine { min-width: 0; }
    #status:not(:empty):has(+ #roomCheck:not(:empty))::after { content: ' · '; }
    #roomCheck b { font: 600 12px/1 var(--mono); letter-spacing: 0.06em; color: var(--text); }
    .bar[data-kind=paused] .dot { background: var(--accent); }
    .bar[data-kind=connecting] .dot { animation: blink 1s infinite; }
    .bar[data-kind=listening] .dot { background: var(--red); box-shadow: 0 0 0 4px rgba(255,69,58,0.22); animation: blink 1s infinite; }
    .bar[data-kind=listening] #status { color: var(--text); }
    .bar[data-kind=error] .dot { background: var(--red); }
    .bar[data-kind=error] .status { align-items: flex-start; }
    .bar[data-kind=error] .dot { margin-top: 6px; align-self: flex-start; }
    .bar[data-kind=error] #status { color: var(--red); }
    @keyframes blink { 50% { opacity: 0.25; } }
    @media (prefers-reduced-motion: reduce) { .dot { animation: none !important; } .bar-fill, .sheet, .sheet-body, .sheet::backdrop, .adv summary::before, .adv::details-content { transition: none; } }

    /* one button shape: 12 px corners; 48 px tall (36 px "small"); primary = accent, ghost = outline, tonal = field */
    button { font: inherit; font-weight: 500; min-height: var(--h); padding: 0 20px; border-radius: var(--r); border: 0;
      background: var(--accent); color: var(--on-accent); }
    /* a tap must be seen: the accent button darkens, the others light up and shrink a little */
    button { transition: transform 0.08s ease, background-color 0.08s ease, filter 0.08s ease; }
    button:active { filter: brightness(0.85); transform: scale(0.97); }
    button.ghost:active, button.tool:active, button.code-btn:active, button.icon:active, .seg button:active, button.welcome-card:active { filter: none; background: rgba(255,255,255,0.16); }
    .seg button.on:active { background: var(--accent); filter: brightness(0.85); }
    button:disabled:active { transform: none; }
    button:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.ghost, button.tonal { background: var(--field); color: var(--text); border: 0; }
    button.small { min-height: var(--h-sm); padding: 0 12px; font-size: 14px; }

    /* the form scrolls when the keyboard (or the open Advanced) leaves it too little room; the side padding is for the focus rings */
    .join { display: flex; flex-direction: column; flex: 1; min-height: 0; margin: 0 -4px; padding: 12px 4px 0; overflow-y: auto; overscroll-behavior: contain; }
    .join label, .group h3 { font-size: 12px; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; color: var(--dim); }
    .join > label { display: block; margin-bottom: 8px; }
    .join .opt { text-transform: none; letter-spacing: 0; }
    .join input.plain { height: var(--h); padding: 0 16px; border-radius: var(--r); border: 0; background: var(--field); color: var(--text); font: inherit; font-size: 14px; letter-spacing: 0; text-transform: none; }
    .join input.plain::placeholder { color: var(--dim); }
    .join input.plain:focus { outline: 0; background: var(--field-focus); }
    input { caret-color: var(--accent); }
    /* a field with its action inside (the secret and Join, the message and Send): one shape, 56 px, the button 48 */
    .combo { display: flex; align-items: center; gap: 4px; height: 56px; padding: 4px 4px 4px 16px; border-radius: var(--r); background: var(--field); }
    .combo input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; background: transparent; color: var(--text); font: inherit; letter-spacing: 0; }
    .combo input::placeholder { color: var(--dim); }
    .combo:focus-within { background: var(--field-focus); }
    .combo.code input { font: 500 16px/1 var(--mono); letter-spacing: 0.04em; text-transform: uppercase; }
    .combo button { flex: none; padding: 0 16px; border-radius: 8px; }
    .combo button:focus-visible { outline-offset: -2px; }
    .combo button.sq { width: 48px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
    .combo input:placeholder-shown + button, .combo.blank button { background: var(--field-2); color: var(--dim); } /* nothing typed: the action is quiet */
    .scan { display: flex; margin-top: 8px; border-radius: var(--r); background: var(--field); }
    .scan:not(:has(button:not([hidden]))) { display: none; }
    .scan button { flex: 1 1 0; min-width: 0; padding: 0 8px; background: transparent; color: var(--text); font-size: 15px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border-radius: 0; }
    .scan button:first-child { border-radius: var(--r) 0 0 var(--r); }
    .scan button:last-child { border-radius: 0 var(--r) var(--r) 0; }
    .scan button + button { box-shadow: -1px 0 0 var(--line); }
    .scan svg { color: var(--dim); width: 18px; height: 18px; }
    .or { display: flex; align-items: center; gap: 12px; margin: 20px 0; font-size: 12px; color: var(--dim); letter-spacing: 0.04em; text-transform: uppercase; }
    .or::before, .or::after { content: ''; flex: 1; height: 1px; background: var(--line); }
    .new { width: 100%; }
    .join:has(.combo input:not(:placeholder-shown)) .new { background: var(--field); color: var(--text); } /* one yellow button at a time */
    .hint { margin: 16px 0 0; font-size: 13px; line-height: 18px; color: var(--dim); letter-spacing: 0; text-wrap: pretty; }
    .hint.err { color: var(--red); }
    .join:has(.hint.err) .combo:not(:focus-within) { outline: 1px solid var(--red); }
    .join .adv { margin-top: 4px; }

    .feed { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 4px; padding: 12px 0; }
    .empty { margin: auto; display: flex; flex-direction: column; align-items: center; gap: 16px; text-align: center; color: var(--dim); }
    .empty p { margin: 0; white-space: pre-line; }
    .msg { align-self: flex-start; max-width: 82%; background: var(--surface); border-radius: 16px 16px 16px 4px; padding: 8px 12px; margin-top: 8px; }
    .msg.cont, .msg:first-child { margin-top: 0; }
    .msg.mine { align-self: flex-end; background: rgba(254,249,145,0.14); border-radius: 16px 16px 4px 16px; }
    .who { display: flex; gap: 8px; align-items: baseline; font-size: 13px; color: var(--dim); font-weight: 500; letter-spacing: 0; }
    .who span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; unicode-bidi: isolate; }
    .who time { flex: none; white-space: nowrap; font-weight: 400; }
    .txt { white-space: pre-wrap; word-break: break-word; unicode-bidi: isolate; }

    /* the dialog has the background and the rounded corners; the scrolling is on the body inside it. Both on one element
       (a scrolling box with rounded corners) left the host's colour showing behind the corners in the Android WebView. */
    .sheet { width: 100%; max-width: 640px; margin: auto auto 0; padding: 0; border: 0; border-radius: 24px 24px 0 0; background: var(--bg); color: var(--text); max-height: none; overflow: visible; }
    .sheet-body { padding: 0 20px max(20px, env(safe-area-inset-bottom)); max-height: 85vh; overflow: auto; overscroll-behavior: contain; }
    .sheet:focus { outline: none; }
    .sheet::backdrop { background: rgba(0,0,0,0.6); }
    /* a sheet slides up and the page dims; closing plays it backwards */
    .sheet { transform: translateY(100%); transition: transform 0.25s ease, overlay 0.25s allow-discrete, display 0.25s allow-discrete; }
    .sheet[open] { transform: none; }
    .sheet::backdrop { background: transparent; transition: background-color 0.25s ease, overlay 0.25s allow-discrete, display 0.25s allow-discrete; }
    .sheet[open]::backdrop { background: rgba(0,0,0,0.6); }
    @starting-style { .sheet[open] { transform: translateY(100%); } .sheet[open]::backdrop { background: transparent; } }
    .qr-check { margin: 8px 0 0; text-align: center; }
    .qr-check b { font: 600 13px/1 var(--mono); letter-spacing: 0.06em; color: var(--text); }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    button.danger-row { width: 100%; margin-top: 16px; background: rgba(255,69,58,0.14); color: var(--red); }
    .sheet-head { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; padding: 20px 0 8px; background: var(--bg); }
    .sheet-head .tool { margin-right: -12px; color: var(--dim); }
    .sheet h2 { margin: 0; font-size: 18px; font-weight: 500; letter-spacing: -0.01em; }
    .sub { margin: 4px 0 16px; font-size: 13px; color: var(--dim); letter-spacing: 0; }
    .group { margin-bottom: 16px; }
    .group h3 { margin: 0 0 8px; }
    .model { display: grid; grid-template-columns: 1fr auto; align-items: center; column-gap: 8px; min-height: 64px; padding: 8px 8px 8px 16px;
      background: var(--surface); border: 1px solid transparent; border-radius: var(--r); margin-bottom: 8px; }
    .model.active { border-color: var(--accent); }
    .model-pick { all: unset; flex: 1; display: flex; align-items: center; gap: 12px; min-height: var(--h); cursor: default; }
    button.model-pick { cursor: pointer; }
    div.model-pick .radio { display: none; }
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
    .bar-progress { grid-column: 1 / -1; height: 6px; margin: 8px 8px 8px 0; background: var(--field); border-radius: 3px; overflow: hidden; }
    .seg-wrap { display: flex; flex-direction: column; gap: 8px; margin: 16px 0; }
    .seg-label { font-size: 12px; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; color: var(--dim); }
    .seg { display: flex; gap: 4px; padding: 4px; background: var(--field); border-radius: var(--r); }
    .seg button { flex: 1; min-height: var(--h-sm); padding: 0 8px; background: transparent; color: var(--dim); font-size: 14px; }
    .seg button.on { background: var(--accent); color: var(--on-accent); }
    .find { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
    .find h3 { margin: 0; font-size: 12px; font-weight: 500; letter-spacing: 0.04em; text-transform: uppercase; color: var(--dim); }
    .find .join-row { display: flex; gap: 8px; }
    .find input { flex: 1; min-width: 0; height: var(--h); padding: 0 16px; border-radius: var(--r); border: 0; background: var(--field); color: var(--text); font: inherit; letter-spacing: 0; text-transform: none; }
    .find input::placeholder { color: var(--dim); }
    .find input:focus { outline: 0; background: var(--field-focus); }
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
