// @vitest-environment happy-dom
// The join screen: the room secret, the server and the key, joining, a new room, scanning, the hint under the form,
// and switching between the join screen and the room (setRoomView).
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { JoinForm } from '../src/shared/types'
import { $, button, buttons, field, mount, pressEnter, settle, typeInto, visible, type Ui } from './ui-dom'

const HINT = 'Messages are encrypted: only people with this secret can read them. Share it only with your group.'
const SHORT = 'The secret is too short: at least 12 letters or digits, not counting dashes and spaces'
const CODE = /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/

let ui: Ui
let onJoin: Mock<(code: string, form: JoinForm) => void>
let onLeave: Mock<() => void>
beforeEach(async () => {
  ui = await mount()
  onJoin = vi.fn<(code: string, form: JoinForm) => void>()
  onLeave = vi.fn<() => void>()
  ui.setRoomHandler(onJoin, onLeave)
})
afterEach(() => vi.useRealTimers())

const secret = () => field('Room secret')
const server = () => $<HTMLInputElement>('#server')
const key = () => $<HTMLInputElement>('#key')
const hint = () => $('#hint')
const advanced = () => $<HTMLDetailsElement>('#advanced')
const joinBtn = () => button('Join')

describe('join form', () => {
  it('is shown outside a room, with the secret field, Join, New room and a folded Advanced section', () => {
    expect(visible(secret())).toBe(true)
    expect(visible(joinBtn())).toBe(true)
    expect(visible(button('New room'))).toBe(true)
    expect(field(/^Server/)).toBe(server())
    expect(field(/^Access key/)).toBe(key())
    expect(advanced().open).toBe(false)
    expect(hint().textContent).toBe(HINT)
    expect($('h1').textContent).toBe('Walkie')
    expect(visible($('h1'))).toBe(true)
    // the room parts are not there yet
    expect(visible($('#feed'))).toBe(false)
    expect(visible($('#say'))).toBe(false)
    expect(buttons(/Copy code/).every(b => !visible(b))).toBe(true)
    expect(visible(button('Show QR'))).toBe(false)
  })

  it('a typed code is upper-cased and grouped by four, the caret stays after the same letter', () => {
    const f = secret()
    typeInto(f, 'k7m2qx9rabcd1234')
    expect(f.value).toBe('K7M2-QX9R-ABCD-1234')

    f.value = 'ABCDEFGH'
    f.setSelectionRange(6, 6) // after F
    f.dispatchEvent(new Event('input', { bubbles: true }))
    expect(f.value).toBe('ABCD-EFGH')
    expect(f.selectionStart).toBe(7) // still after F: A B C D - E F |

    typeInto(f, 'ab-cdef') // dashes typed in other places are moved
    expect(f.value).toBe('ABCD-EF')
  })

  it('a phrase (spaces, other letters) is left as typed', () => {
    typeInto(secret(), 'correct horse battery staple')
    expect(secret().value).toBe('correct horse battery staple')
    typeInto(secret(), 'пароль комнаты один')
    expect(secret().value).toBe('пароль комнаты один')
  })

  it('Join calls the room handler with the code and the server and key as typed (trimmed)', () => {
    typeInto(secret(), 'k7m2qx9rabcd1234')
    typeInto(server(), '  wss://relay.example.com  ')
    typeInto(key(), ' s3cret ')
    joinBtn().click()
    expect(onJoin).toHaveBeenCalledTimes(1)
    expect(onJoin).toHaveBeenCalledWith('K7M2-QX9R-ABCD-1234', { server: 'wss://relay.example.com', key: 's3cret' })
    expect(onLeave).not.toHaveBeenCalled()
  })

  it('Enter in the secret field joins too; empty server and key are empty strings', () => {
    typeInto(secret(), '  correct horse battery staple ')
    pressEnter(secret())
    expect(onJoin).toHaveBeenCalledWith('correct horse battery staple', { server: '', key: '' })
  })

  it('a secret shorter than 12 letters or digits (dashes do not count) does not join and says why', () => {
    typeInto(secret(), 'abcd-efgh-ij') // 12 characters typed, 10 that count
    expect(secret().value).toBe('ABCD-EFGH-IJ')
    joinBtn().click()
    expect(onJoin).not.toHaveBeenCalled()
    expect(hint().textContent).toBe(SHORT)
    expect(hint().classList.contains('err')).toBe(true) // contract: .err marks the hint as an error
  })

  it('an empty secret does not join', () => {
    joinBtn().click()
    expect(onJoin).not.toHaveBeenCalled()
  })

  it('a too short secret opens Advanced when a server or key is typed there (the problem may be there)', () => {
    typeInto(server(), 'wss://x.example')
    typeInto(secret(), 'abcd-efgh-ij') // past the field's minlength (12 as typed), short once dashes are dropped
    joinBtn().click()
    expect(hint().textContent).toBe(SHORT)
    expect(advanced().open).toBe(true)
  })

  it('New room joins a fresh 16-character code with the typed form', () => {
    typeInto(server(), 'wss://relay.example.com')
    button('New room').click()
    button('New room').click()
    expect(onJoin).toHaveBeenCalledTimes(2)
    const [a, formA] = onJoin.mock.calls[0]
    const [b] = onJoin.mock.calls[1]
    expect(a).toMatch(CODE)
    expect(b).toMatch(CODE)
    expect(a).not.toBe(b)
    expect(formA).toEqual({ server: 'wss://relay.example.com', key: '' })
  })
})

describe('fillJoinForm', () => {
  it('fills an empty server and key with the saved ones, opens Advanced and returns the form', () => {
    const form = ui.fillJoinForm({ server: 'wss://saved.example', key: 'k1' })
    expect(form).toEqual({ server: 'wss://saved.example', key: 'k1' })
    expect(server().value).toBe('wss://saved.example')
    expect(key().value).toBe('k1')
    expect(advanced().open).toBe(true)
  })

  it('keeps what the user already typed and returns the form as it is now', () => {
    typeInto(server(), ' wss://typed.example ')
    const form = ui.fillJoinForm({ server: 'wss://saved.example', key: 'k1' })
    expect(server().value).toBe(' wss://typed.example ')
    expect(key().value).toBe('k1')
    expect(form).toEqual({ server: 'wss://typed.example', key: 'k1' })
  })

  it('nothing saved: the fields stay empty and Advanced stays folded', () => {
    expect(ui.fillJoinForm({ server: '', key: '' })).toEqual({ server: '', key: '' })
    expect(advanced().open).toBe(false)
  })

  it('the join that follows uses the filled-in server and key', () => {
    ui.fillJoinForm({ server: 'wss://saved.example', key: 'k1' })
    typeInto(secret(), 'k7m2qx9rabcd1234')
    joinBtn().click()
    expect(onJoin).toHaveBeenCalledWith('K7M2-QX9R-ABCD-1234', { server: 'wss://saved.example', key: 'k1' })
  })
})

describe('the hint under the join form (drawStatus notice)', () => {
  it('shows a notice as an error and restores the hint with an empty one', () => {
    ui.drawStatus({ kind: 'notice', text: 'Invalid server address' })
    expect(hint().textContent).toBe('Invalid server address')
    expect(hint().classList.contains('err')).toBe(true) // contract
    expect(advanced().open).toBe(false) // nothing typed there

    ui.drawStatus({ kind: 'notice', text: '' })
    expect(hint().textContent).toBe(HINT)
    expect(hint().classList.contains('err')).toBe(false)
  })

  it('a notice opens Advanced when a server or a key is typed', () => {
    typeInto(key(), 'k1')
    ui.drawStatus({ kind: 'notice', text: 'Wrong access key' })
    expect(advanced().open).toBe(true)
  })

  it('setNotice is the same notice', () => {
    ui.setNotice('Room is full')
    expect(hint().textContent).toBe('Room is full')
    ui.setNotice('')
    expect(hint().textContent).toBe(HINT)
  })
})

describe('setRoomView', () => {
  it('in a room: the join form and the name go, the code, QR, status, feed, message field and Leave come', () => {
    ui.setRoomView('K7M2QX9RABCD1234')
    expect(visible(secret())).toBe(false)
    expect(visible(joinBtn())).toBe(false)
    expect(visible($('h1'))).toBe(false)
    expect(visible(button(/Copy code/))).toBe(true)
    expect(visible(button('Show QR'))).toBe(true)
    expect(visible($('#feed'))).toBe(true)
    expect(visible($('#say'))).toBe(true)
    expect(visible(button('Send'))).toBe(true)
    expect(visible($('[role="status"]'))).toBe(true)
    // Leave lives in the settings sheet
    button('Settings').click()
    expect(visible(button('Leave room'))).toBe(true)
  })

  it('back outside: the join screen again, and the secret of the room just left is in the field', () => {
    ui.setRoomView('K7M2QX9RABCD1234')
    ui.setRoomView('')
    expect(visible(secret())).toBe(true)
    expect(visible($('h1'))).toBe(true)
    expect(visible($('#feed'))).toBe(false)
    expect(visible($('#say'))).toBe(false)
    expect(visible(button(/Copy code/))).toBe(false)
    expect(visible(button('Show QR'))).toBe(false)
    expect(secret().value).toBe('K7M2-QX9R-ABCD-1234')
    button('Settings').click()
    expect(visible(button('Leave room'))).toBe(false)
  })

  it('a room joined with a phrase gives the phrase back on leaving', () => {
    ui.setRoomView('correct horse battery staple')
    ui.setRoomView('')
    expect(secret().value).toBe('correct horse battery staple')
  })

  it('outside a room from the start the field stays empty', () => {
    ui.setRoomView('')
    expect(secret().value).toBe('')
  })

  it('Leave room in the settings closes the sheet and calls the leave handler', () => {
    ui.setRoomView('K7M2QX9RABCD1234')
    button('Settings').click()
    const sheet = $<HTMLDialogElement>('#settings')
    expect(sheet.open).toBe(true)
    button('Leave room').click()
    expect(onLeave).toHaveBeenCalledTimes(1)
    expect(sheet.open).toBe(false)
    expect(onJoin).not.toHaveBeenCalled()
  })
})

describe('scanning a room QR', () => {
  it('the scan buttons appear only once the app gives the scanners', () => {
    expect(visible(button('Scan QR'))).toBe(false)
    expect(visible(button('From photo'))).toBe(false)
    ui.setScanHandlers(
      async () => undefined,
      async () => undefined,
    )
    expect(visible(button('Scan QR'))).toBe(true)
    expect(visible(button('From photo'))).toBe(true)
  })

  it('a found secret goes into the field, clears the notice and joins at once', async () => {
    const album = vi.fn(async () => 'ABCD-EFGH-JKMN-PQRS')
    ui.setScanHandlers(async () => null, album)
    ui.setNotice('old error')
    typeInto(server(), 'wss://relay.example.com')
    button('From photo').click()
    await settle()
    expect(album).toHaveBeenCalledTimes(1)
    expect(secret().value).toBe('ABCD-EFGH-JKMN-PQRS')
    expect(hint().textContent).toBe(HINT)
    expect(onJoin).toHaveBeenCalledWith('ABCD-EFGH-JKMN-PQRS', { server: 'wss://relay.example.com', key: '' })
  })

  it('no secret in the photo (null): the notice says so; cancelled (undefined): nothing is said', async () => {
    let result: string | null | undefined = null
    ui.setScanHandlers(
      async () => result,
      async () => undefined,
    )
    button('Scan QR').click()
    await settle()
    expect(hint().textContent).toBe('No room QR code found in the photo. Take it closer, with the whole code in the frame.')
    expect(hint().classList.contains('err')).toBe(true)

    ui.setNotice('')
    result = undefined
    button('Scan QR').click()
    await settle()
    expect(hint().textContent).toBe(HINT)
    expect(onJoin).not.toHaveBeenCalled()
  })

  it('the button is disabled while a scan runs and enabled again after it, also after a failure', async () => {
    let finish!: (v: string | null | undefined) => void
    let fail!: (e: Error) => void
    const camera = vi
      .fn<() => Promise<string | null | undefined>>()
      .mockImplementationOnce(() => new Promise(r => (finish = r)))
      .mockImplementationOnce(() => new Promise((_, j) => (fail = j)))
    ui.setScanHandlers(camera, async () => undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    button('Scan QR').click()
    expect(button('Scan QR').disabled).toBe(true)
    finish(undefined)
    await settle()
    expect(button('Scan QR').disabled).toBe(false)

    button('Scan QR').click()
    fail(new Error('camera refused'))
    await settle()
    expect(button('Scan QR').disabled).toBe(false)
    expect(hint().textContent).toBe(HINT) // a failed scan says nothing on the screen (only in the log)
    expect(onJoin).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
