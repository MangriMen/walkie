// A bottom sheet: a native modal <dialog> (focus trap, Esc and the backdrop come with it) with a title and a close
// button. The dialog keeps its own open state; a SheetControl opens and closes it.
import type { JSX } from '@solidjs/web'

import { closeOnBackdrop } from './dom'
import { IconClose } from './icons'
import { t } from './text'

export interface SheetControl {
  /** For the <dialog>'s ref. */
  ref(d: HTMLDialogElement): void
  open(): void
  close(): void
  isOpen(): boolean
}

export function createSheet(): SheetControl {
  let dialog: HTMLDialogElement | undefined

  return {
    ref: d => {
      dialog = d
      d.tabIndex = -1 // focusable itself (the JSX types refuse tabindex on a <dialog>)
    },

    open() {
      dialog?.showModal()
      dialog?.focus() // not the first button: it would show a focus ring on open
    },

    close: () => dialog?.close(),
    isOpen: () => dialog?.open ?? false,
  }
}

export function Sheet(props: {
  control: SheetControl
  id: string
  titleId: string
  title: string
  children: JSX.Element
}) {
  return (
    <dialog
      id={props.id}
      class="sheet"
      aria-labelledby={props.titleId}
      ref={props.control.ref}
      onClick={closeOnBackdrop}
    >
      <div class="sheet-body">
        <div class="sheet-head">
          <h2 id={props.titleId}>{props.title}</h2>
          <button
            type="button"
            class="tool"
            aria-label={t('close')}
            onClick={() => props.control.close()}
          >
            <IconClose />
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  )
}
