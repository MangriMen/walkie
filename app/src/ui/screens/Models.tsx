// The speech model sheet and the chip in the bar that opens it. The sheet: the first-run choices, the models grouped
// by language, the Whisper language, an error line, and finding more models. It opens by itself once while no model
// is ready to use.
import { For, Show, createEffect, createMemo } from 'solid-js'
import { LANG_NAMES } from '../../asr/modelStore'
import { langLabel } from '../../speech/label'
import { type Speech, type SpeechRow, progress, speech, speechHandler } from '../channels'
import { Seg } from '../components/Seg'
import { Sheet, type SheetControl } from '../components/Sheet'
import { IconMic } from '../components/icons'
import { t, worded } from '../text'
import { FindModels } from './FindModels'
import { ModelRow, sizeText } from './ModelRow'

/** First run: three big choices by language, each one a recommended model; one tap picks it and starts the download. */
const WELCOME = [
  { id: 'gigaam-v4', label: 'welcomeRu', tag: 'welcomeBest' },
  { id: 'en-small', label: 'welcomeEn', tag: 'welcomeFast' },
  { id: 'whisper-base', label: 'welcomeOther', tag: '' },
] as const

/** Before the app has told the models: an empty sheet. */
const NOT_TOLD: Speech = { rows: [], activeId: null, note: '', whisperLang: null }

const currentOf = (s: Speech | null) => s?.rows.find(r => r.id === s.activeId)

/** The chip in the bar: the chosen model's language, or "Choose" (with a red dot while no model is ready). */
export function SpeechChip(props: { onOpen(): void }) {
  const current = createMemo(() => currentOf(speech()))

  function label() {
    const c = current()

    if (c) {
      return worded(() => langLabel(c))
    }

    return speech() ? t('chooseChip') : '…'
  }

  return (
    <button
      id="speechBtn"
      type="button"
      class={['tool', { attn: speech() !== null && !current()?.installed }]}
      aria-haspopup="dialog"
      aria-label={t('speechAria')}
      onClick={() => props.onOpen()}
    >
      <IconMic />
      <span id="speechChip">{label()}</span>
    </button>
  )
}

export function ModelsSheet(props: { control: SheetControl }) {
  const told = () => speech() !== null
  const shown = () => speech() ?? NOT_TOLD
  const current = createMemo(() => currentOf(speech()))
  const needsModel = createMemo(() => told() && !current()?.installed)
  let opened = false

  // first run (nothing chosen) or the chosen model is not on the phone yet: open the sheet once
  createEffect(needsModel, need => {
    if (!need || opened || props.control.isOpen()) {
      return
    }

    opened = true
    props.control.open()
  })

  return (
    <Sheet control={props.control} id="sheet" titleId="sheetTitle" title={t('speechTitle')}>
      <p class="sub">{t('speechSub')}</p>
      <Show when={told() && !current()}>
        <Welcome rows={shown().rows} />
      </Show>
      <div id="speechRows" class="models">
        <For each={groupsOf(shown().rows)} keyed={g => g.lang}>
          {g => <ModelGroup lang={g().lang} rows={g().rows} activeId={shown().activeId} />}
        </For>
      </div>
      <WhisperLang lang={shown().whisperLang} />
      <p id="speechNote" class={['hint', { err: shown().note !== '' }]}>
        {shown().note}
      </p>
      <FindModels />
    </Sheet>
  )
}

/** The language Whisper is told ('' = detect it); null: not a Whisper model, no switch. */
function WhisperLang(props: { lang: string | null }) {
  return (
    <Seg
      id="whisperLang"
      label={t('whisperLang')}
      hidden={props.lang === null}
      value={props.lang}
      options={[
        { value: '', label: t('auto') },
        { value: 'ru', label: 'Русский' },
        { value: 'en', label: 'English' },
      ]}
      onPick={lang => speechHandler().setLang(lang)}
    />
  )
}

function Welcome(props: { rows: SpeechRow[] }) {
  const cards = () => WELCOME.flatMap(w => props.rows.filter(r => r.id === w.id).map(r => ({ ...w, row: r })))

  return (
    <div id="welcome" class="welcome">
      <h3>{t('welcomeTitle')}</h3>
      <For each={cards()}>
        {c => (
          <button type="button" class="welcome-card" onClick={() => speechHandler().pick(c.row.id)}>
            <span class="model-title">{t(c.label)}</span>
            <span class="model-note">{[c.row.title, sizeText(c.row.bytes), c.tag && t(c.tag)].filter(Boolean).join(' · ')}</span>
          </button>
        )}
      </For>
      <p class="hint">{t('welcomeAlso')}</p>
    </div>
  )
}

/** The rows of one language under its name. */
function ModelGroup(props: { lang: string; rows: SpeechRow[]; activeId: string | null }) {
  const name = () => (props.lang === 'multi' ? t('manyLangs') : (LANG_NAMES[props.lang] ?? props.lang.toUpperCase()))

  return (
    <section class="group">
      <h3>{name()}</h3>
      <For each={props.rows} keyed={r => r.id}>
        {r => <ModelRow row={r()} active={r().id === props.activeId} live={progress()[r().id]} />}
      </For>
    </section>
  )
}

/** The rows by language, the languages in the order they first come. */
function groupsOf(rows: SpeechRow[]) {
  const langs = [...new Set(rows.map(r => r.lang))]

  return langs.map(lang => ({ lang, rows: rows.filter(r => r.lang === lang) }))
}
