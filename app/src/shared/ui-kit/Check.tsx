// The room's check code in words: "check TTJN" / "код TTJN", the word quiet, the code in bold. Nothing without a code.
import { Show } from 'solid-js'

import { t } from './text'

const MARK = '\u0001'

export function Check(props: { code: string }) {
  const parts = () => t('check', { code: MARK }).split(MARK)

  return (
    <Show when={props.code}>
      {parts()[0]}
      <b>{props.code}</b>
      {parts()[1] ?? ''}
    </Show>
  )
}
