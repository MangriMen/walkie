// The phone screen: the bar, then the join screen or the room (the feed and the message field), and three sheets
// (the speech models, the room QR code, the settings). What it shows comes from the app store; what the user does goes
// to the app's intents.
import { createMemo, createSignal } from 'solid-js'
import { render } from '@solidjs/web'
import { formatSecret } from '../room/crypto'
import type { JoinForm } from '../shared/types'
import type { AppStore } from '../state/model'
import { type PhoneStatus, phoneStatus } from '../state/status'
import { createSheet } from './components/Sheet'
import { holdTooltips, trackViewport } from './dom'
import { Bar } from './screens/Bar'
import { Feed } from './screens/Feed'
import { Join, type PhotoScan } from './screens/Join'
import { type JoinFields, createJoinFields } from './screens/joinForm'
import { ModelsSheet } from './screens/Models'
import { QrSheet, qrImage } from './screens/QrSheet'
import { type Draft, Say, createDraft } from './screens/Say'
import { Settings } from './screens/Settings'
import { markLang, worded } from './text'
import { select, useStore } from './useStore'
import './styles.css'

/** What the user can ask the app for. */
export interface Intents {
  /** Join the room `code` with the server and the key of the join form. */
  join(code: string, form: JoinForm): void
  leave(): void
  /** Send a typed message; false = not sent (offline): the text stays in the field. */
  say(text: string): boolean
  /** The room secret in a photo from the camera or the album; without them there are no scan buttons. */
  scan?: { camera: PhotoScan; album: PhotoScan }
}

/** What main.ts gets back from mountUi(). */
export interface Ui {
  /** The app's actions, once they exist: the screen is up before the glasses bridge (until then a tap does nothing). */
  connect(intents: Intents): void
  /** Fills in the saved server and key (a field the user is already typing in is kept); returns the form as it is now. */
  fillForm(saved: JoinForm): JoinForm
  /** Puts a refused typed message back into the field (unless something new was typed meanwhile). */
  putBack(text: string): void
}

/** Draws the screen into `root` once; it follows the store from then on. */
export function mountUi(root: HTMLElement, deps: { store: AppStore }): Ui {
  const [intents, setIntents] = createSignal<Intents | null>(null)
  const fields = createJoinFields()
  const draft = createDraft()

  markLang()
  trackViewport()
  render(() => <App store={deps.store} intents={intents()} fields={fields} draft={draft} />, root)

  return { connect: i => setIntents(i), fillForm: fields.fill, putBack: draft.putBack }
}

/** The notice under the join form ('' = the hint). */
const noticeOf = (s: PhoneStatus) => (s.kind === 'notice' ? s.text : '')

/** The room's check code ('' = not known yet, or outside a room). */
const checkOf = (s: PhoneStatus) => (s.kind === 'status' ? s.check : '')

interface AppProps {
  store: AppStore
  intents: Intents | null
  fields: JoinFields
  draft: Draft
}

function App(props: AppProps) {
  const state = useStore(props.store)
  const code = select(state, s => formatSecret(s.room))
  const status = createMemo(() => worded(() => phoneStatus(state(), Date.now())))
  const sheets = { models: createSheet(), qr: createSheet(), settings: createSheet() }
  const [qrSvg, setQrSvg] = createSignal('')

  const inRoom = () => code() !== ''

  async function showQr() {
    setQrSvg(await qrImage(code()))
    sheets.qr.open()
  }

  return (
    <main class="app" ref={el => holdTooltips(el)}>
      <Bar
        code={code()}
        status={status()}
        onQr={showQr}
        onSpeech={() => sheets.models.open()}
        onSettings={() => sheets.settings.open()}
      />
      <Join
        fields={props.fields}
        room={code()}
        notice={noticeOf(status())}
        formNotice={!!state().joinNotice}
        scan={props.intents?.scan}
        onJoin={(c, form) => props.intents?.join(c, form)}
      />
      <Feed hidden={!inRoom()} />
      <Say draft={props.draft} hidden={!inRoom()} onSay={text => props.intents?.say(text) ?? false} />
      <ModelsSheet control={sheets.models} />
      <QrSheet control={sheets.qr} code={code()} check={checkOf(status())} svg={qrSvg()} />
      <Settings control={sheets.settings} inRoom={inRoom()} onLeave={() => props.intents?.leave()} />
    </main>
  )
}
