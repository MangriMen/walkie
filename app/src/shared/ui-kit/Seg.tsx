// A segmented choice: a labelled radio group of buttons, the chosen one in the accent colour.
import { For } from 'solid-js'

import { Button } from './Button'

export interface SegOption<T extends string> {
  value: T
  label: string
}

interface SegProps<T extends string> {
  label: string
  options: SegOption<T>[]
  value: T | null
  onPick(value: T): void
  id?: string
  hidden?: boolean
}

export function Seg<T extends string>(props: SegProps<T>) {
  return (
    <div class="seg-wrap" id={props.id} hidden={props.hidden}>
      <span class="seg-label">{props.label}</span>
      <div class="seg" role="radiogroup" aria-label={props.label}>
        <For each={props.options}>
          {o => (
            <Button
              role="radio"
              class={{ on: o.value === props.value }}
              aria-checked={o.value === props.value ? 'true' : 'false'}
              onClick={() => props.onPick(o.value)}
            >
              {o.label}
            </Button>
          )}
        </For>
      </div>
    </div>
  )
}
