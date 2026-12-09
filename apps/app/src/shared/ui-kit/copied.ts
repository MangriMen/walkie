// "Copied" for a moment after a copy: a button shows it instead of its label or icon.
import { type Accessor, createSignal } from 'solid-js'

const SHOW_MS = 1500

/** copied() is true for 1.5 s after confirm(); a second confirm() meanwhile changes nothing. */
export function createCopied(): [copied: Accessor<boolean>, confirm: () => void] {
  const [copied, setCopied] = createSignal(false)
  let timer = 0

  function confirm() {
    if (timer) {
      return
    }

    setCopied(true)

    timer = window.setTimeout(() => {
      timer = 0
      setCopied(false)
    }, SHOW_MS)
  }

  return [copied, confirm]
}
