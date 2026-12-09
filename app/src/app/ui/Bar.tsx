// The top bar. Outside a room: the name and the tools. In a room: the room code (tap = copy), the tools, and the
// status line under them (the dot says the state, the text why, then the check code).
import { For, Show } from 'solid-js'
import type { PhoneStatus } from '@/features/status'
import { Check } from '@/shared/ui-kit'
import { createCopied } from '@/shared/ui-kit'
import { IconCheck, IconCopy, IconMenu, IconQr } from '@/shared/ui-kit'
import { copyText } from '@/shared/ui-kit'
import type { Speech } from '@/features/speech/ui'
import { t } from '@/shared/ui-kit'
import { SpeechChip } from '@/features/speech/ui'

type Line = Extract<PhoneStatus, { kind: 'status' }>

interface BarProps {
  /** The room code as shown ('' = outside a room). */
  code: string
  status: PhoneStatus
  /** The speech models for the chip (null = not told yet). */
  speech: Speech | null
  onQr(): void
  onSpeech(): void
  onSettings(): void
}

export function Bar(props: BarProps) {
  const inRoom = () => props.code !== ''
  const line = () => (props.status.kind === 'status' ? props.status : null)

  return (
    <header id="bar" class={['bar', { 'in-room': inRoom() }]} data-kind={line()?.dot}>
      <h1 hidden={inRoom()}>Walkie</h1>
      <CodeButton code={props.code} />
      <div class="actions">
        <button
          id="qrCode"
          type="button"
          class="tool"
          aria-haspopup="dialog"
          aria-label={t('showQr')}
          hidden={!inRoom()}
          onClick={() => props.onQr()}
        >
          <IconQr />
        </button>
        <SpeechChip speech={props.speech} onOpen={() => props.onSpeech()} />
        <button
          id="settingsBtn"
          type="button"
          class="tool"
          aria-haspopup="dialog"
          aria-label={t('settingsAria')}
          onClick={() => props.onSettings()}
        >
          <IconMenu />
        </button>
      </div>
      <StatusLine line={line()} hidden={!inRoom()} />
    </header>
  )
}

/** The room code; a tap copies it, and the icon turns into a check mark for a moment. */
function CodeButton(props: { code: string }) {
  const [copied, confirm] = createCopied()
  let text!: HTMLElement

  async function copy() {
    if (await copyText(props.code, () => getSelection()?.selectAllChildren(text))) {
      confirm()
    }
  }

  return (
    <button id="copyCode" type="button" class="code-btn" hidden={!props.code} onClick={copy}>
      <RoomCode code={props.code} ref={el => (text = el)} />
      <span class="sr">{t('copyCode')}</span>
      <span class="code-ico">{copied() ? <IconCheck /> : <IconCopy />}</span>
    </button>
  )
}

/**
 * A generated secret is four groups on one line; the dashes stay in the text but take no room (copying and the QR
 * still get the whole secret). Any other secret just wraps.
 */
function RoomCode(props: { code: string; ref(el: HTMLElement): void }) {
  const groups = () => (/^[^-\s]+(-[^-\s]+){3}$/.test(props.code) ? props.code.split('-') : null)

  return (
    <span id="roomCode" class={['room-code', { plain: !groups() }]} ref={props.ref}>
      <Show when={groups()} fallback={props.code}>
        {parts => (
          <For each={parts()} keyed={false}>
            {(part, i) => (
              <>
                <Show when={i > 0}>
                  <span class="sep" aria-hidden="true">
                    -
                  </span>
                </Show>
                <span class="g">{part()}</span>
              </>
            )}
          </For>
        )}
      </Show>
    </span>
  )
}

function StatusLine(props: { line: Line | null; hidden: boolean }) {
  return (
    <div id="roomStatus" class="status" hidden={props.hidden}>
      <i id="roomDot" class="dot" />
      <span id="statusLine">
        <span id="status" role="status">
          {props.line?.text ?? ''}
        </span>
        <span id="roomCheck" class="check">
          <Check code={props.line?.check ?? ''} />
        </span>
      </span>
    </div>
  )
}
