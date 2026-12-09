// The join form's fields, kept outside the component: the app fills in the saved server and key (fill), and the
// secret of a room just left goes back into its field.
import { createEffect, createMemo, createSignal } from 'solid-js'

import type { JoinForm } from '../model/roomForm'

export type JoinFields = ReturnType<typeof createJoinFields>

export function createJoinFields() {
  const [secret, setSecret] = createSignal('')
  const [server, setServer] = createSignal('')
  const [key, setKey] = createSignal('')
  let advanced: HTMLDetailsElement | undefined
  let secretField: HTMLInputElement | undefined

  /** A server or a key is part of what the user may need to fix: do not keep it folded away. */
  function openAdvanced() {
    if (advanced) {
      advanced.open = true
    }
  }

  /** Fills in a saved server and key, unless the user is already typing one; returns the form as it is now. */
  function fill(saved: JoinForm): JoinForm {
    const typed = { server: server().trim(), key: key().trim() }
    const filled = { server: typed.server ? '' : saved.server, key: typed.key ? '' : saved.key }

    if (!typed.server) {
      setServer(saved.server)
    }

    if (!typed.key) {
      setKey(saved.key)
    }

    if (filled.server || filled.key) {
      openAdvanced()
    }

    return { server: (typed.server || saved.server).trim(), key: (typed.key || saved.key).trim() }
  }

  return {
    secret,
    setSecret,
    server,
    setServer,
    key,
    setKey,
    fill,
    openAdvanced,

    advancedRef(d: HTMLDetailsElement) {
      advanced = d
    },

    secretRef(input: HTMLInputElement) {
      secretField = input
    },

    /** The secret field lets the keyboard go. */
    blur: () => secretField?.blur(),

    /** The server and the key as typed now (trimmed: '' = the default relay, no key). */
    form: (): JoinForm => ({ server: server().trim(), key: key().trim() }),

    /** A server or a key is typed. */
    typed: () => server().trim() !== '' || key().trim() !== '',
  }
}

/**
 * The form follows the app (call it in the component). In a room the secret field lets the keyboard go; back on the
 * join screen it holds the secret of the room just left (left by mistake before sharing it: the secret is not lost).
 * A notice about the form itself opens the server and the key when one of them is typed: it may be the cause.
 */
export function followApp(
  fields: JoinFields,
  app: { room: () => string; formNotice: () => boolean },
) {
  const showAdvanced = createMemo(() => app.formNotice() && fields.typed())

  createEffect(app.room, (room, before) => {
    if (room) {
      fields.blur()
    } else if (before) {
      fields.setSecret(before)
    }
  })

  createEffect(showAdvanced, show => {
    if (show) {
      fields.openAdvanced()
    }
  })
}
