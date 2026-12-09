// Typing instead of talking: the message field and Send. A message the app could not send stays in the field.
import { createSignal } from 'solid-js'

import { Button, IconSend, t } from '@/shared/ui-kit'

import { MAX_TEXT } from '../model/outbox'

// The longest text the field takes: five messages (a longer one is cut into messages of MAX_TEXT characters).
const MAX_TYPED = MAX_TEXT * 5

export type Draft = ReturnType<typeof createDraft>

/** The text in the field, kept outside the component: a message the relay refused is put back into it. */
export function createDraft() {
  const [text, setText] = createSignal('')

  return {
    text,
    setText,

    /** Puts a refused message back, unless something new was typed meanwhile. */
    putBack(refused: string) {
      if (!text()) {
        setText(refused)
      }
    },
  }
}

/** onSay: false = not sent (offline): the text stays in the field. */
export function Say(props: { draft: Draft; hidden: boolean; onSay(text: string): boolean }) {
  let field!: HTMLInputElement

  function send(e: SubmitEvent) {
    e.preventDefault()
    const text = props.draft.text().trim()

    if (text && props.onSay(text)) {
      props.draft.setText('')
    }

    field.focus() // keeps the keyboard up for the next message
  }

  return (
    // Send is quiet while there is nothing but spaces (:placeholder-shown would count them as text)
    <form
      id="sayForm"
      class={['combo', { blank: !props.draft.text().trim() }]}
      hidden={props.hidden}
      onSubmit={send}
    >
      <input
        id="say"
        ref={el => (field = el)}
        placeholder={t('sayPh')}
        aria-label={t('sayAria')}
        enterkeyhint="send"
        autocomplete="off"
        maxlength={MAX_TYPED}
        value={props.draft.text()}
        onInput={e => props.draft.setText(e.currentTarget.value)}
      />
      <Button type="submit" class="sq" aria-label={t('sayBtn')}>
        <IconSend />
      </Button>
    </form>
  )
}
