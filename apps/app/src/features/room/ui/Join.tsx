// The join screen: the room secret (typed, scanned from a QR photo, or a new one), the hint or the error under the
// form, and the folded server and access key.
import type { JSX } from '@solidjs/web'
import { Show, createSignal } from 'solid-js'

import type { Key } from '@/shared/i18n'
import { Button, IconCamera, IconImage, keepFieldVisible, t } from '@/shared/ui-kit'

import { MAX_SECRET, formatSecret, generateSecret, looksGenerated, secretOk } from '../model/crypto'
import { KEY_MAX, type PhotoScan, type JoinForm } from '../model/roomForm'
import { weakReason } from '../model/strength'
import { type JoinFields, followApp } from './joinForm'

interface JoinProps {
  fields: JoinFields
  /** The room shown ('' = this screen). */
  room: string
  /** Why we are on this screen, from the app ('' = nothing to say). */
  notice: string
  /** The notice is about the form itself (a bad server or key, a failed rejoin): the server and key may be the cause. */
  formNotice: boolean
  onJoin(code: string, form: JoinForm): void
  scan?: { camera: PhotoScan; album: PhotoScan }
}

/** The "or" line between the secret and a new room. */
const Or = () => (
  <div class="or">
    <span>{t('or')}</span>
  </div>
)

/** "New room" joins with 16 random characters = 80 bits: the room id and the key are derived from the secret, so it must not be guessable. */
export function Join(props: JoinProps) {
  const [own, setOwn] = createSignal<Key | ''>('') // our own notice: a too short secret, no QR code in the photo
  const [asked, setAsked] = createSignal('') // the scanned secret waiting for "Yes, join" ('' = no question)
  const notice = () => (own() ? t(own() as Key) : props.notice)

  followApp(props.fields, { room: () => props.room, formNotice: () => props.formNotice })

  function typed(secret: string) {
    setOwn('')
    setAsked('')
    props.fields.setSecret(secret)
  }

  function join(code: string) {
    setOwn('')
    setAsked('')
    props.onJoin(code, props.fields.form())
  }

  function submit(e: SubmitEvent) {
    e.preventDefault()
    const code = props.fields.secret().trim()

    const why = refusal(code)

    return why ? setOwn(why) : join(code)
  }

  function scanned(secret: string | null) {
    if (secret === null) {
      setOwn('scanNone')

      return
    }

    const code = formatSecret(secret).trim()
    typed(code)
    setAsked(code) // a QR can hold anything that looks like a secret: nothing is joined before the person agrees
  }

  return (
    <form
      id="joinForm"
      class="join"
      hidden={props.room !== ''}
      ref={keepFieldVisible}
      onSubmit={submit}
    >
      <label for="room">{t('roomSecret')}</label>
      <div class="combo code">
        <SecretField ref={props.fields.secretRef} value={props.fields.secret()} onTyped={typed} />
        <Button type="submit">{t('join')}</Button>
      </div>
      <ScanButtons scan={props.scan} onDone={scanned} />
      <ScanConfirm code={asked()} onYes={join} onNo={() => setAsked('')} />
      <Or />
      <Button id="newRoom" class="new" onClick={() => join(generateSecret())}>
        {t('newRoom')}
      </Button>
      <Tip secret={props.fields.secret()} />
      <p id="hint" class={['hint', { err: notice() !== '' }]}>
        {notice() || t('hint')}
      </p>
      <Advanced fields={props.fields} />
    </form>
  )
}

/** Why a typed secret is not joined ('' = it is): too short (counted without dashes and spaces) or too easy to guess.
 *  A scanned secret is not checked for that: its room exists already. */
function refusal(code: string): Key | '' {
  return secretOk(code) ? weakReason(code) : 'secretShort'
}

/** A valid secret that was made up (not of the generated shape): a nudge towards "New room". */
function Tip(props: { secret: string }) {
  return (
    <Show when={secretOk(props.secret) && !looksGenerated(props.secret)}>
      <p id="nudge" class="hint nudge">
        {t((weakReason(props.secret) || 'typedWeaker') as Key)}
      </p>
    </Show>
  )
}

/** The secret: a typed or pasted code gets its dashes by itself; the caret stays after the same letter. */
function SecretField(props: {
  value: string
  ref(el: HTMLInputElement): void
  onTyped(value: string): void
}) {
  function typed(e: InputEvent & { currentTarget: HTMLInputElement }) {
    const input = e.currentTarget
    const v = input.value
    const formatted = formatSecret(v)

    if (formatted !== v) {
      const caret = caretAfter(
        formatted,
        v.slice(0, input.selectionStart ?? v.length).replace(/-/g, '').length,
      )
      input.value = formatted
      input.setSelectionRange(caret, caret)
    }

    props.onTyped(formatted)
  }

  return (
    <input
      id="room"
      ref={props.ref}
      placeholder="K7M2-QX9R-ABCD-1234"
      maxlength={MAX_SECRET}
      enterkeyhint="go"
      autocapitalize="characters"
      autocorrect="off"
      spellcheck="false"
      autocomplete="off"
      value={props.value}
      onInput={typed}
    />
  )
}

/** The position in `formatted` right after its `chars`-th character that is not a dash. */
function caretAfter(formatted: string, chars: number): number {
  let n = 0
  let pos = 0

  while (pos < formatted.length && n < chars) {
    if (formatted[pos] !== '-') {
      n++
    }

    pos++
  }

  return pos
}

/** The two ways to scan a secret: the camera and a photo from the album. */
function ScanButtons(props: { scan?: JoinProps['scan']; onDone(secret: string | null): void }) {
  return (
    <div class="scan">
      <ScanButton
        scan={props.scan?.camera}
        label={t('scanQr')}
        icon={<IconCamera />}
        onDone={props.onDone}
      />
      <ScanButton
        scan={props.scan?.album}
        label={t('scanAlbum')}
        icon={<IconImage />}
        onDone={props.onDone}
      />
    </div>
  )
}

/** The scanned secret and the question "join?": shown until it is answered or the field is edited. */
function ScanConfirm(props: { code: string; onYes(code: string): void; onNo(): void }) {
  return (
    <Show when={props.code}>
      <div id="scanConfirm" class="confirm" role="group">
        <p>
          {t('scanConfirm')} <b>{props.code}</b>
        </p>
        <div>
          <Button onClick={() => props.onYes(props.code)}>{t('scanJoin')}</Button>
          <Button variant="ghost" onClick={props.onNo}>
            {t('cancel')}
          </Button>
        </div>
      </div>
    </Show>
  )
}

/** "Scan QR" or "From photo": only once the app gives the scanner; disabled while a scan runs. */
function ScanButton(props: {
  scan?: PhotoScan
  label: string
  icon: JSX.Element
  onDone(secret: string | null): void
}) {
  const [busy, setBusy] = createSignal(false)

  async function run() {
    setBusy(true)

    try {
      const secret = await props.scan?.()

      if (secret !== undefined) {
        props.onDone(secret)
      }
    } catch (err) {
      console.warn('scan failed', err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button hidden={!props.scan} disabled={busy()} onClick={run}>
      {props.icon}
      <span>{props.label}</span>
    </Button>
  )
}

/** The relay address and its access key, folded away: most people never need them. */
function Advanced(props: { fields: JoinFields }) {
  return (
    <details id="advanced" class="adv" ref={props.fields.advancedRef}>
      <summary>{t('advanced')}</summary>
      <label for="server">
        <span>{t('server')}</span> <span class="opt">{t('optional')}</span>
      </label>
      <input
        id="server"
        class="plain"
        placeholder={t('serverPh')}
        inputmode="url"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        autocomplete="off"
        value={props.fields.server()}
        onInput={e => props.fields.setServer(e.currentTarget.value)}
      />
      <label for="key">
        <span>{t('accessKey')}</span> <span class="opt">{t('optional')}</span>
      </label>
      <input
        id="key"
        class="plain"
        placeholder={t('keyPh')}
        maxlength={KEY_MAX}
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        autocomplete="off"
        value={props.fields.key()}
        onInput={e => props.fields.setKey(e.currentTarget.value)}
      />
    </details>
  )
}
