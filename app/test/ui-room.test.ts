// @vitest-environment happy-dom
// Inside a room: the room code in the bar (copy, QR), the status line and the check code (from the store, worded by
// status/model/status.ts phoneStatus), and the typed message (intents.say, putBack).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  $,
  NO_INTENTS,
  button,
  mount,
  pressEnter,
  settle,
  typeInto,
  visible,
  type Ui,
} from './ui-dom'

let ui: Ui

beforeEach(async () => {
  ui = await mount({ intents: { join() {}, leave() {}, say: () => false } })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const say = () => $<HTMLInputElement>('#say')
const codeButton = () => button(/Copy code/)

describe('the room code', () => {
  it('a code is shown in groups of four, the text keeps its dashes', () => {
    ui.set({ room: 'k7m2qx9rabcd1234' })
    expect($('#roomCode').textContent).toBe('K7M2-QX9R-ABCD-1234')
    expect(codeButton().textContent).toContain('K7M2-QX9R-ABCD-1234')
  })

  it('a phrase is shown as it is', () => {
    ui.set({ room: 'correct horse battery staple' })
    expect($('#roomCode').textContent).toBe('correct horse battery staple')
  })

  it('tapping the code copies the whole secret', async () => {
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    codeButton().click()
    await settle()
    expect(await navigator.clipboard.readText()).toBe('K7M2-QX9R-ABCD-1234')
  })

  it('without the async clipboard the secret is copied the old way, as text (not as the drawn groups)', async () => {
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('not a secure context'))
    let copied = ''
    // happy-dom has no execCommand: this one fires the copy event a browser would, and reads what the page put in it
    const exec = vi.fn((cmd: string) => {
      const data = new DataTransfer()
      const e = new ClipboardEvent('copy', { clipboardData: data, cancelable: true })
      document.dispatchEvent(e)
      copied = data.getData('text/plain')

      return cmd === 'copy'
    })
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })

    try {
      codeButton().click()
      await settle()
      expect(exec).toHaveBeenCalledWith('copy')
      expect(copied).toBe('K7M2-QX9R-ABCD-1234')
    } finally {
      delete (document as { execCommand?: unknown }).execCommand
    }
  })

  it('Show QR opens a sheet with the code as a QR image, the code as text and the check code', async () => {
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    ui.set({ roomLabel: 'TTJN' })
    button('Show QR').click()
    await vi.waitFor(() => expect($<HTMLDialogElement>('#qrSheet').open).toBe(true))
    const sheet = $<HTMLDialogElement>('#qrSheet')
    expect(sheet.getAttribute('aria-labelledby')).toBe('qrTitle')
    expect($('#qrTitle').textContent).toBe('Room')
    expect($('[role="img"]', sheet).getAttribute('aria-label')).toBeTruthy()
    expect($('[role="img"] svg', sheet)).toBeTruthy()
    expect($('#qrText').textContent).toBe('K7M2-QX9R-ABCD-1234')
    expect(sheet.textContent).toContain('check TTJN: must match for everyone in this room')
    expect($('#qrCheck b').textContent).toBe('TTJN')

    button('Close', sheet).click()
    expect(sheet.open).toBe(false)
  })

  it('the code button shows a check mark for a moment after copying', async () => {
    vi.useFakeTimers()
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    const btn = codeButton()
    const icon = () => btn.querySelector('svg path')!.getAttribute('d')
    const before = icon()
    btn.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(icon()).not.toBe(before)
    expect($('#roomCode').textContent).toBe('K7M2-QX9R-ABCD-1234') // the code itself stays
    await vi.advanceTimersByTimeAsync(1500)
    expect(icon()).toBe(before)
  })

  // Was a bug: while the room key is still being derived the check code is '' (status/model/status.ts), and the sheet showed
  // a lone ": must match for everyone in this room".
  it('Show QR before the check code is known shows no stray colon, and the check once it is known', async () => {
    ui.set({ room: 'K7M2-QX9R-ABCD-1234', roomLabel: '…', conn: { kind: 'connecting' } })
    button('Show QR').click()
    await vi.waitFor(() => expect($<HTMLDialogElement>('#qrSheet').open).toBe(true))
    expect($('#qrCheck').textContent).toBe('')
    expect(visible($('#qrCheck'))).toBe(false)

    ui.set({ roomLabel: 'TTJN' }) // the key is ready while the sheet is open
    expect($('#qrCheck').textContent).toBe('check TTJN:')
    expect(visible($('#qrCheck'))).toBe(true)
  })

  it('leaving the room closes the QR sheet (the old code must not stay on the screen)', async () => {
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    button('Show QR').click()
    await vi.waitFor(() => expect($<HTMLDialogElement>('#qrSheet').open).toBe(true))
    ui.set({ room: '' })
    expect($<HTMLDialogElement>('#qrSheet').open).toBe(false)
  })
})

describe('the status line', () => {
  beforeEach(() => ui.set({ room: 'K7M2-QX9R-ABCD-1234' }))

  it('shows the text in the status role and the dot kind on the bar', () => {
    ui.set({ phase: 'rec', roomLabel: '…' })
    expect($('[role="status"]').textContent).toBe('Recording…')
    expect($('#bar').dataset.kind).toBe('listening') // contract: #bar[data-kind] colours the dot
    expect($('#roomCheck').textContent).toBe('')

    ui.set({
      phase: 'idle',
      roomLabel: 'TTJN',
      conn: { kind: 'error', text: 'Server unavailable', fatal: false },
    })

    expect($('[role="status"]').textContent).toBe('Server unavailable')
    expect($('#bar').dataset.kind).toBe('error')

    ui.set({ conn: { kind: 'ok' } })
    expect($('[role="status"]').textContent).toBe('')
    expect($('#bar').dataset.kind).toBe('paused')
  })

  it('the check code follows the text, the code itself in bold, worded by the language', async () => {
    ui.set({ conn: { kind: 'connecting' }, roomLabel: 'TTJN' })
    expect($('[role="status"]').textContent).toBe('Connecting…')
    expect($('#roomCheck').textContent).toBe('check TTJN')
    expect($('#roomCheck b').textContent).toBe('TTJN')
    expect(visible($('#roomCheck'))).toBe(true)

    ui = await mount({ uiLang: 'ru' })
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    ui.set({ conn: { kind: 'connecting' }, roomLabel: 'TTJN' })
    expect($('#roomCheck').textContent).toBe('код TTJN')
  })

  it('a join notice while in a room stays off the status line and shows on the join screen', () => {
    ui.set({ phase: 'rec', roomLabel: '…' })
    ui.set({ joinNotice: 'x' })
    expect($('[role="status"]').textContent).toBe('Recording…')
    ui.set({ room: '', phase: 'idle' })
    expect($('#hint').textContent).toBe('x')
  })
})

describe('the typed message', () => {
  let sent: string[]
  let online: boolean

  beforeEach(() => {
    ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
    sent = []
    online = true
    ui.connect({ ...NO_INTENTS, say: text => (sent.push(text), online) })
  })

  it('the field has a placeholder and a label', () => {
    expect(say().placeholder).toBe('Type a message')
    expect(say().getAttribute('aria-label')).toBe('Message text')
    expect(say().maxLength).toBe(2500)
  })

  it('Send sends the trimmed text and clears the field when it went out', () => {
    typeInto(say(), '  hello there ')
    button('Send').click()
    expect(sent).toEqual(['hello there'])
    expect(say().value).toBe('')
  })

  it('Enter sends too', () => {
    typeInto(say(), 'via enter')
    pressEnter(say())
    expect(sent).toEqual(['via enter'])
    expect(say().value).toBe('')
  })

  it('offline (the handler says false) the text stays in the field', () => {
    online = false
    typeInto(say(), 'not yet')
    button('Send').click()
    expect(sent).toEqual(['not yet'])
    expect(say().value).toBe('not yet')
  })

  it('nothing but spaces is not sent', () => {
    typeInto(say(), '   ')
    button('Send').click()
    pressEnter(say())
    expect(sent).toEqual([])
  })

  it('the field keeps the focus after sending (the keyboard stays up)', () => {
    typeInto(say(), 'one')

    ;(document.activeElement as HTMLElement | null)?.blur()
    button('Send').click()
    expect(document.activeElement).toBe(say())
  })

  it('putBack puts a refused message back into an empty field', () => {
    ui.putBack('came back')
    expect(say().value).toBe('came back')
  })

  it('putBack does not overwrite something typed meanwhile', () => {
    typeInto(say(), 'newer')
    ui.putBack('came back')
    expect(say().value).toBe('newer')
  })
})
