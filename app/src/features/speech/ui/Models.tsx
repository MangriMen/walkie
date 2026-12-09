// The speech model sheet and the chip in the bar that opens it. The sheet: the first-run choices, the models grouped
// by language, the Whisper language, an error line, and finding more models. It opens by itself once while no model
// is ready to use.
import { For, Show, createEffect, createMemo } from 'solid-js'

import { Seg, Sheet, type SheetControl, IconMic, t, worded } from '@/shared/ui-kit'

import { LANG_NAMES } from '../api/modelStore'
import { langLabel } from '../model/label'
import { FindModels } from './FindModels'
import { ModelRow, sizeText } from './ModelRow'
import type { Speech, SpeechActions, SpeechRow } from './speechModels'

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
export function SpeechChip(props: { speech: Speech | null; onOpen(): void }) {
  const current = createMemo(() => currentOf(props.speech))

  function label() {
    const c = current()

    if (c) {
      return worded(() => langLabel(c))
    }

    return props.speech ? t('chooseChip') : '…'
  }

  return (
    <button
      id="speechBtn"
      type="button"
      class={['tool', { attn: props.speech !== null && !current()?.installed }]}
      aria-haspopup="dialog"
      aria-label={t('speechAria')}
      onClick={() => props.onOpen()}
    >
      <IconMic />
      <span id="speechChip">{label()}</span>
    </button>
  )
}

interface ModelsProps {
  control: SheetControl
  /** The models as the app told them (null = not told yet). */
  speech: Speech | null
  /** Download fractions newer than the rows, by model id (Ui.speech.progress). */
  live: Readonly<Record<string, number>>
  actions: SpeechActions
}

export function ModelsSheet(props: ModelsProps) {
  const told = () => props.speech !== null
  const shown = () => props.speech ?? NOT_TOLD
  const current = createMemo(() => currentOf(props.speech))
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
        <Welcome rows={shown().rows} onPick={id => props.actions.pick(id)} />
      </Show>
      <div id="speechRows" class="models">
        <For each={groupsOf(shown().rows)} keyed={g => g.lang}>
          {g => (
            <ModelGroup
              lang={g().lang}
              rows={g().rows}
              activeId={shown().activeId}
              live={props.live}
              actions={props.actions}
            />
          )}
        </For>
      </div>
      <WhisperLang lang={shown().whisperLang} onPick={lang => props.actions.setLang(lang)} />
      <p id="speechNote" class={['hint', { err: shown().note !== '' }]}>
        {shown().note}
      </p>
      <FindModels actions={props.actions} />
    </Sheet>
  )
}

/** The language Whisper is told ('' = detect it); null: not a Whisper model, no switch. */
function WhisperLang(props: { lang: string | null; onPick(lang: string): void }) {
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
      onPick={lang => props.onPick(lang)}
    />
  )
}

function Welcome(props: { rows: SpeechRow[]; onPick(id: string): void }) {
  const cards = () =>
    WELCOME.flatMap(w => props.rows.filter(r => r.id === w.id).map(r => ({ ...w, row: r })))

  return (
    <div id="welcome" class="welcome">
      <h3>{t('welcomeTitle')}</h3>
      <For each={cards()}>
        {c => (
          <button type="button" class="welcome-card" onClick={() => props.onPick(c.row.id)}>
            <span class="model-title">{t(c.label)}</span>
            <span class="model-note">
              {[c.row.title, sizeText(c.row.bytes), c.tag && t(c.tag)].filter(Boolean).join(' · ')}
            </span>
          </button>
        )}
      </For>
      <p class="hint">{t('welcomeAlso')}</p>
    </div>
  )
}

/** The rows of one language under its name. */
interface GroupProps {
  lang: string
  rows: SpeechRow[]
  activeId: string | null
  live: Readonly<Record<string, number>>
  actions: SpeechActions
}

function ModelGroup(props: GroupProps) {
  const name = () =>
    props.lang === 'multi' ? t('manyLangs') : (LANG_NAMES[props.lang] ?? props.lang.toUpperCase())

  return (
    <section class="group">
      <h3>{name()}</h3>
      <For each={props.rows} keyed={r => r.id}>
        {r => (
          <ModelRow
            row={r()}
            active={r().id === props.activeId}
            live={props.live[r().id]}
            actions={props.actions}
          />
        )}
      </For>
    </section>
  )
}

/** The rows by language, the languages in the order they first come. */
function groupsOf(rows: SpeechRow[]) {
  const langs = [...new Set(rows.map(r => r.lang))]

  return langs.map(lang => ({ lang, rows: rows.filter(r => r.lang === lang) }))
}
