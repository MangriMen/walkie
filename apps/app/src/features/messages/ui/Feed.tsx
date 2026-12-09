// The messages of the room, oldest first: the user's own on the right, the author line left out for the same author
// within two minutes. Stays at the bottom while the reader is at the bottom.
import { For, Show, createEffect, createMemo } from 'solid-js'

import { clockText } from '@/shared/i18n'
import { t, worded } from '@/shared/ui-kit'

import type { RelayMsg } from '../model/message'

const SAME_AUTHOR_S = 120 // seconds between two messages of one author that share the author line
const BOTTOM_PX = 40 // this close to the bottom counts as at the bottom

/** What the feed draws of a message (`ts` is Unix seconds). */
export type FeedMsg = Pick<RelayMsg, 'uid' | 'name' | 'text' | 'ts'>

/** The messages of the room, oldest first (Ui.showFeed). */
export interface FeedData {
  msgs: readonly FeedMsg[]
  /** Our own user id: our messages are drawn as ours. */
  myUid: number
}

interface Row {
  msg: FeedMsg
  mine: boolean
  /** Follows a message of the same author: no author line. */
  cont: boolean
}

function rowsOf({ msgs, myUid }: FeedData): Row[] {
  return msgs.map((m, i) => {
    const prev = msgs[i - 1]
    const cont =
      !!prev && prev.uid === m.uid && prev.name === m.name && m.ts - prev.ts < SAME_AUTHOR_S

    return { msg: m, mine: m.uid === myUid, cont }
  })
}

export function Feed(props: { feed: FeedData; hidden: boolean }) {
  const rows = createMemo(() => rowsOf(props.feed))
  let box!: HTMLElement
  let atBottom = true

  createEffect(rows, () => {
    if (atBottom) {
      box.scrollTop = box.scrollHeight
    }
  })

  function scrolled() {
    atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < BOTTOM_PX
  }

  return (
    <section
      id="feed"
      class="feed"
      hidden={props.hidden}
      ref={el => (box = el)}
      onScroll={scrolled}
    >
      <Show when={rows().length > 0} fallback={<Empty />}>
        <For each={rows()} keyed={r => r.msg}>
          {r => <Message row={r()} />}
        </For>
      </Show>
    </section>
  )
}

function Empty() {
  return (
    <div class="empty">
      <p>{t('emptyFeed')}</p>
    </div>
  )
}

function Message(props: { row: Row }) {
  return (
    <div class={['msg', { mine: props.row.mine, cont: props.row.cont }]}>
      <Show when={!props.row.cont}>
        <div class="who">
          <span>{props.row.mine ? t('you') : props.row.msg.name}</span>
          <time>{worded(() => clockText(props.row.msg.ts))}</time>
        </div>
      </Show>
      <div class="txt">{props.row.msg.text}</div>
    </div>
  )
}
