// The phone screen: the bar, then the join screen or the room (the feed and the message field), and three sheets
// (the speech models, the room QR code, the settings). What it shows comes from the app store, and the feed and the
// speech models from what mountUi() returns; what the user does goes to the app's intents.
import { render } from '@solidjs/web'
import { createMemo, createSignal } from 'solid-js'

import { Feed, type FeedData, type FeedMsg } from '@/features/messages/ui'
import { formatSecret, type PhotoScan, type JoinForm } from '@/features/room'
import {
  Join,
  type JoinFields,
  createJoinFields,
  QrSheet,
  qrImage,
  type Draft,
  Say,
  createDraft,
} from '@/features/room/ui'
import {
  ModelsSheet,
  NO_SPEECH,
  type SpeechActions,
  type SpeechModels,
  type SpeechView,
  createSpeechModels,
} from '@/features/speech/ui'
import { type PhoneStatus, phoneStatus, type AppStore } from '@/features/status'
import { select, useStore } from '@/features/status/ui'
import {
  applyTheme,
  createSheet,
  holdTooltips,
  trackViewport,
  markLang,
  worded,
} from '@/shared/ui-kit'

import { Bar } from './Bar'

import './styles.css'
import { Settings } from './Settings'

/** What the user can ask the app for. */
export interface Intents {
  /** Join the room `code` with the server and the key of the join form. */
  join(code: string, form: JoinForm): void
  leave(): void
  /** Send a typed message; false = not sent (offline): the text stays in the field. */
  say(text: string): boolean
  /** The room secret in a photo from the camera or the album; without them there are no scan buttons. */
  scan?: { camera: PhotoScan; album: PhotoScan }
  /** The speech model sheet: choose, download, delete and find models (speech/lib/speechSettings.ts). */
  speech: SpeechActions
}

/** What main.ts gets back from mountUi(). */
export interface Ui {
  /** The app's actions, once they exist: the screen is up before the glasses bridge (until then a tap does nothing). */
  connect(intents: Intents): void
  /** Fills in the saved server and key (a field the user is already typing in is kept); returns the form as it is now. */
  fillForm(saved: JoinForm): JoinForm
  /** Puts a refused typed message back into the field (unless something new was typed meanwhile). */
  putBack(text: string): void
  /** The messages of the room, oldest first (messages/lib/messages.ts). The list may be the app's own array: it is copied. */
  showFeed(msgs: readonly FeedMsg[], myUid: number): void
  /** The speech models and their downloads (speech/lib/speechSettings.ts). */
  speech: SpeechView
}

/** Draws the screen into `root` once; it follows the store from then on. */
export function mountUi(root: HTMLElement, deps: { store: AppStore }): Ui {
  const [intents, setIntents] = createSignal<Intents | null>(null)
  const [feed, setFeed] = createSignal<FeedData>({ msgs: [], myUid: -1 })
  const speech = createSpeechModels()
  const fields = createJoinFields()
  const draft = createDraft()

  markLang()
  applyTheme()
  trackViewport()

  render(
    () => (
      <App
        store={deps.store}
        intents={intents()}
        fields={fields}
        draft={draft}
        feed={feed()}
        speech={speech}
      />
    ),
    root,
  )

  return {
    connect: i => setIntents(i),
    fillForm: fields.fill,
    putBack: draft.putBack,
    showFeed: (msgs, myUid) => setFeed({ msgs: [...msgs], myUid }),
    speech: speech.view,
  }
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
  feed: FeedData
  speech: SpeechModels
}

function App(props: AppProps) {
  const state = useStore(props.store)
  const code = select(state, s => formatSecret(s.room))
  const status = createMemo(() => worded(() => phoneStatus(state(), Date.now())))
  const sheets = { models: createSheet(), qr: createSheet(), settings: createSheet() }
  const [qrSvg, setQrSvg] = createSignal('')

  const inRoom = () => code() !== ''

  async function showQr() {
    try {
      setQrSvg(await qrImage(code()))
    } catch (err) {
      console.error('QR code failed:', err) // the lazy chunk did not load: no sheet without an image

      return
    }

    sheets.qr.open()
  }

  return (
    <main class="app" ref={el => holdTooltips(el)}>
      <Bar
        code={code()}
        status={status()}
        speech={props.speech.models()}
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
      <Feed feed={props.feed} hidden={!inRoom()} />
      <Say
        draft={props.draft}
        hidden={!inRoom()}
        onSay={text => props.intents?.say(text) ?? false}
      />
      <ModelsSheet
        control={sheets.models}
        speech={props.speech.models()}
        live={props.speech.live()}
        actions={props.intents?.speech ?? NO_SPEECH}
      />
      <QrSheet control={sheets.qr} code={code()} check={checkOf(status())} svg={qrSvg()} />
      <Settings
        control={sheets.settings}
        inRoom={inRoom()}
        onLeave={() => props.intents?.leave()}
      />
    </main>
  )
}
