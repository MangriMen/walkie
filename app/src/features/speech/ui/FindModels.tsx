// Finding more speech models: a name is searched on Hugging Face (each repo found has Add), an "owner/name" or a
// link is added directly. The line under it says where models come from, what happened, or what went wrong.
import { For, createSignal } from 'solid-js'

import { t } from '@/shared/ui-kit'
import { errText } from '@/shared/utils'

import { parseRepo } from '../api/modelStore'
import type { SpeechActions } from './speechModels'

interface Found {
  repo: string
  added: boolean
}

/** The line under the search; a function, so it is worded again when the language changes. */
interface Note {
  text: () => string
  err: boolean
}

type Say = (text: () => string, err?: boolean) => void

/** What finding models asks the app for. */
type Finder = Pick<SpeechActions, 'search' | 'add'>

export function FindModels(props: { actions: Finder }) {
  const [query, setQuery] = createSignal('')
  const [found, setFound] = createSignal<Found[]>([])
  const [note, setNote] = createSignal<Note>({ text: () => t('findNote'), err: false })
  let busy = false

  const say: Say = (text, err = false) => setNote({ text, err })

  async function find(e: SubmitEvent) {
    e.preventDefault()
    const q = query().trim()

    if (!q || busy) {
      return
    }

    busy = true
    setFound([])
    say(() => t('searching'))

    try {
      setFound(await lookUp(q, say, props.actions))
    } catch (err) {
      say(() => errText(err), true)
    }

    busy = false
  }

  return (
    <form id="findForm" class="find" onSubmit={find}>
      <h3>{t('addModel')}</h3>
      <div class="join-row">
        <input
          id="findQ"
          type="search"
          placeholder={t('findPh')}
          enterkeyhint="search"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          autocomplete="off"
          value={query()}
          onInput={e => setQuery(e.currentTarget.value)}
        />
        <button type="submit" class="ghost">
          {t('search')}
        </button>
      </div>
      <div id="findRows">
        <For each={found()}>
          {f => <FoundRow found={f} add={props.actions.add} onError={text => say(text, true)} />}
        </For>
      </div>
      <p id="findNote" class={['hint', { err: note().err }]}>
        {note().text()}
      </p>
    </form>
  )
}

/** A name is searched; "owner/name" or a link adds that repo directly. Returns the repos found (none after an add). */
async function lookUp(q: string, say: Say, actions: Finder): Promise<Found[]> {
  const isLink = q.includes('/')
  const repo = isLink ? parseRepo(q) : null

  if (isLink && !repo) {
    say(() => t('notRepo'), true)

    return []
  }

  if (repo) {
    await actions.add(repo)
    say(() => t('addedSee'))

    return []
  }

  const list = await actions.search(q)
  say(() => (list.length ? '' : t('nothingFound')))

  return list
}

type AddState = 'add' | 'adding' | 'added'

/** A repo found, with Add (Added once it is in the list; "…" while it is being added). */
function FoundRow(props: { found: Found; add: Finder['add']; onError(text: () => string): void }) {
  const [state, setState] = createSignal<AddState>(() => (props.found.added ? 'added' : 'add'))
  const label = { add: () => t('add'), adding: () => '…', added: () => t('added') }

  async function add() {
    const repo = props.found.repo
    setState('adding')

    try {
      await props.add(repo)
      setState('added')
    } catch (err) {
      setState('add')
      props.onError(() => `${repo}: ${errText(err)}`)
    }
  }

  return (
    <div class="found">
      <span class="found-name">{props.found.repo}</span>
      <button type="button" class="ghost small" disabled={state() !== 'add'} onClick={add}>
        {label[state()]()}
      </button>
    </div>
  )
}
