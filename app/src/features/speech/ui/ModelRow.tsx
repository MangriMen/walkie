// One speech model in the sheet. Installed: a radio (tap = use it), "In use" or "Ready", and a delete button that asks
// first. Not on the phone: Download. Downloading: the MB so far, a bar, and Cancel.
import { Show, createSignal, onCleanup } from 'solid-js'

import { hasKey } from '@/shared/i18n'
import { Progress, IconTrash, t } from '@/shared/ui-kit'

import type { SpeechActions, SpeechRow } from './speechModels'

const BIG_MODEL = 150e6 // bytes: worth a word about the memory it takes
const ARMED_MS = 3000

const mb = (bytes: number) => Math.round(bytes / 1e6)

/** "247 MB": the number keeps its unit on the same line (a no-break space). */
export const sizeText = (bytes: number) => `${mb(bytes)}\u00a0${t('mb')}`

const progressText = (frac: number, bytes: number) =>
  t('downloading', { a: mb(frac * bytes), b: mb(bytes), mb: t('mb') })

/** What a row says under its title: our own wording for the built-in models, the repo's for added ones. */
function noteOf(r: SpeechRow) {
  const note = hasKey(`model.${r.id}`)
    ? t(`model.${r.id}` as never)
    : r.note.replace(/ · Hugging Face$/, '')
  const ram = r.bytes > BIG_MODEL ? ` · ${t('lotsRam')}` : ''

  return `${note} · ${sizeText(r.bytes)}${ram}`
}

/** Under the title: the download so far (fraction 0..1), or the model's note. */
const rowNote = (r: SpeechRow, fraction: number | null) =>
  fraction === null ? noteOf(r) : progressText(fraction, r.bytes)

interface RowProps {
  row: SpeechRow
  active: boolean
  /** A newer download fraction than the row's own (Ui.speech.progress). */
  live: number | undefined
  actions: SpeechActions
}

export function ModelRow(props: RowProps) {
  const fraction = () => (props.row.progress === null ? null : (props.live ?? props.row.progress))
  const note = () => rowNote(props.row, fraction())

  return (
    <div class={['model', { active: props.active }]} data-id={props.row.id}>
      <Show
        when={props.row.installed}
        fallback={
          <div class="model-pick">
            <ModelText title={props.row.title} note={note()} />
          </div>
        }
      >
        <button
          type="button"
          class="model-pick"
          role="radio"
          aria-checked={props.active ? 'true' : 'false'}
          onClick={() => props.actions.select(props.row.id)}
        >
          <ModelText title={props.row.title} note={note()} />
        </button>
      </Show>
      <div class="model-side">
        <Side
          row={props.row}
          active={props.active}
          downloading={fraction() !== null}
          actions={props.actions}
        />
      </div>
      <Show when={fraction() !== null}>
        <Progress value={fraction() ?? 0} />
      </Show>
    </div>
  )
}

function ModelText(props: { title: string; note: string }) {
  return (
    <>
      <span class="radio" />
      <span class="model-text">
        <span class="model-title">{props.title}</span>
        <span class="model-note">{props.note}</span>
      </span>
    </>
  )
}

function Side(props: {
  row: SpeechRow
  active: boolean
  downloading: boolean
  actions: SpeechActions
}) {
  const id = () => props.row.id

  return (
    <Show
      when={!props.downloading}
      fallback={<SmallButton label={t('cancel')} onClick={() => props.actions.cancel(id())} />}
    >
      <Show
        when={props.row.installed}
        fallback={
          <SmallButton label={t('download')} onClick={() => props.actions.download(id())} />
        }
      >
        <span class={['model-state', { ok: props.active }]}>
          {props.active ? t('inUse') : t('ready')}
        </span>
        <DeleteButton title={props.row.title} onDelete={() => props.actions.remove(id())} />
      </Show>
    </Show>
  )
}

function SmallButton(props: { label: string; onClick(): void }) {
  return (
    <button type="button" class="ghost small" onClick={() => props.onClick()}>
      {props.label}
    </button>
  )
}

/** A trash icon; the first tap arms it ("Delete?"), the second deletes, so a slip does not throw away a download. */
function DeleteButton(props: { title: string; onDelete(): void }) {
  const [armed, setArmed] = createSignal(false)
  let timer = 0

  /** Back to the icon: the next tap asks again. */
  function disarm() {
    window.clearTimeout(timer)
    timer = 0
    setArmed(false)
  }

  onCleanup(() => window.clearTimeout(timer))

  function tap() {
    if (timer) {
      disarm() // one delete per confirmation: a third tap asks again
      props.onDelete()

      return
    }

    setArmed(true)
    timer = window.setTimeout(disarm, ARMED_MS)
  }

  return (
    <button
      type="button"
      class={['icon', { armed: armed() }]}
      aria-label={t('deleteLabel', { title: props.title })}
      onClick={tap}
    >
      {armed() ? t('deleteQ') : <IconTrash />}
    </button>
  )
}
