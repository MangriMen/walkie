// @vitest-environment happy-dom
// The settings sheet: opening and closing, the language, the theme, the clock, the mark for new hidden messages, the log.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $, button, mount, radio, settle, visible, type Ui } from './dom'

const ALERT = 'Mark new messages while the text is hidden'

let ui: Ui

beforeEach(async () => {
  ui = await mount()
})

afterEach(() => vi.restoreAllMocks())

const sheet = () => $<HTMLDialogElement>('#settings')
const checked = (e: HTMLElement) => e.getAttribute('aria-checked')

describe('the settings sheet', () => {
  it('opens from the menu button and closes with its close button', () => {
    expect(sheet().open).toBe(false)
    button('Settings').click()
    expect(sheet().open).toBe(true)
    expect($(`#${sheet().getAttribute('aria-labelledby')}`).textContent).toBe('Settings')
    button('Close', sheet()).click()
    expect(sheet().open).toBe(false)
  })

  it('Leave room is there only in a room', () => {
    button('Settings').click()
    expect(visible(button('Leave room'))).toBe(false)
    ui.set({ room: 'correct horse battery staple' })
    expect(visible(button('Leave room'))).toBe(true)
  })

  it('a tap on the backdrop (outside the sheet box) closes it, a tap inside does not', () => {
    button('Settings').click()
    // happy-dom has no layout: the box is 0x0 at 0,0, so (0,0) is inside and (500,500) is outside
    sheet().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0 }))
    expect(sheet().open).toBe(true)
    sheet().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 500, clientY: 500 }))
    expect(sheet().open).toBe(false)
  })
})

describe('icon buttons held down', () => {
  afterEach(() => vi.useRealTimers())

  it('show their label in a bubble; the tap that ends the hold does nothing', () => {
    vi.useFakeTimers()
    const btn = button('Settings')
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    vi.advanceTimersByTime(400)
    const tip = document.querySelector('body > .tip') // contract: the bubble is a .tip on <body>
    expect(tip?.textContent).toBe('Settings')
    btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    expect(document.querySelector('.tip')).toBeNull()
    btn.click()
    expect(sheet().open).toBe(false)
    btn.click() // the next, ordinary tap works
    expect(sheet().open).toBe(true)
  })

  it('a bubble over a button at the screen edge is moved in: the whole bubble stays on the screen', () => {
    vi.useFakeTimers()
    const btn = button('Settings')
    const width = 174 // a long label; happy-dom has no layout, so the sizes are set here

    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width)

    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(window.innerWidth - 40, 10, 40, 40),
    )

    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    vi.advanceTimersByTime(400)

    const centre = parseFloat((document.querySelector('body > .tip') as HTMLElement).style.left)
    expect(centre + width / 2).toBeLessThanOrEqual(window.innerWidth - 8)

    btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    vi.restoreAllMocks()
  })

  it('a short tap shows no bubble', () => {
    vi.useFakeTimers()
    const btn = button('Settings')
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    vi.advanceTimersByTime(100)
    btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    vi.advanceTimersByTime(1000)
    expect(document.querySelector('.tip')).toBeNull()
    btn.click()
    expect(sheet().open).toBe(true)
  })
})

describe('language', () => {
  it('Auto is chosen at first; the page follows the WebView language (en here)', () => {
    expect(checked(radio('Language', 'Auto'))).toBe('true')
    expect(checked(radio('Language', 'English'))).toBe('false')
    expect(checked(radio('Language', 'Русский'))).toBe('false')
    expect(document.documentElement.lang).toBe('')
    expect(visible(button('Join'))).toBe(true)
  })

  it('choosing Русский translates the whole page at once and is saved', () => {
    radio('Language', 'Русский').click()
    expect(localStorage.getItem('uiLang')).toBe('ru')
    expect(document.documentElement.lang).toBe('ru')
    expect(checked(radio('Язык', 'Русский'))).toBe('true')
    expect(checked(radio('Язык', 'Авто'))).toBe('false')
    expect(button('Войти')).toBeTruthy()
    expect(button('Новая комната')).toBeTruthy()
    expect(button('Настройки')).toBeTruthy()
    expect($<HTMLInputElement>('#server').placeholder).toBe('relay.example.com')
    expect($<HTMLInputElement>('#key').placeholder).toBe('только если его требует сервер')
    expect($<HTMLInputElement>('#say').placeholder).toBe('Написать сообщение')
    expect($('#hint').textContent).toMatch(/^Сообщения зашифрованы/)

    radio('Язык', 'English').click()
    expect(localStorage.getItem('uiLang')).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(button('Join')).toBeTruthy()
  })

  it('a saved choice is used from the start', async () => {
    ui = await mount({ uiLang: 'ru' })
    expect(checked(radio('Язык', 'Русский'))).toBe('true')
    expect(button('Войти')).toBeTruthy()
  })

  it('an error under the join form is kept as it is when the language changes', () => {
    ui.set({ joinNotice: 'Invalid server address' })
    radio('Language', 'Русский').click()
    expect($('#hint').textContent).toBe('Invalid server address')
    ui.set({ joinNotice: '' })
    expect($('#hint').textContent).toMatch(/^Сообщения зашифрованы/)
  })
})

describe('theme', () => {
  const marked = () => document.documentElement.dataset.theme

  it('System at first: the page is not marked, the phone decides', () => {
    expect(checked(radio('Theme', 'System'))).toBe('true')
    expect(marked()).toBeUndefined()
  })

  it('Light and Dark mark the page and are saved; System clears the mark', () => {
    radio('Theme', 'Dark').click()
    expect(checked(radio('Theme', 'Dark'))).toBe('true')
    expect(marked()).toBe('dark')
    expect(localStorage.getItem('theme')).toBe('dark')
    radio('Theme', 'Light').click()
    expect(marked()).toBe('light')
    radio('Theme', 'System').click()
    expect(marked()).toBeUndefined()
    expect(localStorage.getItem('theme')).toBe('system')
  })

  it('a saved choice is used from the start', async () => {
    ui = await mount({ theme: 'light' })
    expect(checked(radio('Theme', 'Light'))).toBe('true')
    expect(marked()).toBe('light')
  })
})

describe('time format', () => {
  it('Auto at first; 12 h / 24 h are chosen and saved', () => {
    expect(checked(radio('Time format', 'Auto'))).toBe('true')
    radio('Time format', '24 h').click()
    expect(checked(radio('Time format', '24 h'))).toBe('true')
    expect(checked(radio('Time format', 'Auto'))).toBe('false')
    expect(localStorage.getItem('clock')).toBe('24')
    radio('Time format', '12 h').click()
    expect(checked(radio('Time format', '12 h'))).toBe('true')
    expect(localStorage.getItem('clock')).toBe('12')
  })

  it('the feed shows the times in the chosen format once it is drawn again', () => {
    ui.set({ room: 'correct horse battery staple' })
    const draw = () =>
      ui.showFeed([{ uid: 1, name: 'A', text: 'x', ts: Date.UTC(2026, 0, 1, 15, 4) / 1000 }], 7)
    radio('Time format', '24 h').click()
    draw()
    const t24 = $('#feed time').textContent!
    radio('Time format', '12 h').click()
    draw()
    const t12 = $('#feed time').textContent!
    expect(t24).toMatch(/^\d{2}:04$/)
    expect(t12).toMatch(/04\s?(AM|PM)$/)
  })
})

describe('the mark for new messages while the text is hidden', () => {
  it('On by default; Off is saved', () => {
    expect(checked(radio(ALERT, 'On'))).toBe('true')
    expect(checked(radio(ALERT, 'Off'))).toBe('false')
    radio(ALERT, 'Off').click()
    expect(checked(radio(ALERT, 'Off'))).toBe('true')
    expect(checked(radio(ALERT, 'On'))).toBe('false')
    expect(localStorage.getItem('hiddenAlert')).toBe('0')
    radio(ALERT, 'On').click()
    expect(localStorage.getItem('hiddenAlert')).toBe('1')
  })

  it('a saved Off is shown as Off', async () => {
    ui = await mount({ hiddenAlert: '0' })
    expect(checked(radio(ALERT, 'Off'))).toBe('true')
  })
})

describe('the log', () => {
  const console0 = { ...console }
  afterEach(() => Object.assign(console, console0))

  it('opening it shows the collected console lines; Copy puts them on the clipboard', async () => {
    const { installLog } = await import('@/shared/log/log') // the same module instance the page uses
    installLog('9.9.9')
    console.info('hello from the test')
    button('Settings').click()
    const box = $<HTMLDetailsElement>('#logBox')
    box.open = true

    await vi.waitFor(() =>
      expect($<HTMLTextAreaElement>('#logText').value).toContain('hello from the test'),
    )

    expect($<HTMLTextAreaElement>('#logText').value).toContain('Walkie 9.9.9')
    expect($<HTMLTextAreaElement>('#logText').readOnly).toBe(true)

    console.info('a later line')
    button('Copy', sheet()).click()
    await settle()
    const copied = await navigator.clipboard.readText()
    expect(copied).toContain('hello from the test')
    expect(copied).toContain('a later line') // Copy takes the log as it is now
  })

  it('Copy says "Copied" for a moment', async () => {
    vi.useFakeTimers()

    try {
      button('Settings').click()
      const copy = button('Copy', sheet())
      copy.click()
      await vi.advanceTimersByTimeAsync(0)
      expect(copy.textContent).toBe('Copied')
      copy.click() // a second tap meanwhile must not make "Copied" the label for good
      await vi.advanceTimersByTimeAsync(1500)
      expect(copy.textContent).toBe('Copy')
    } finally {
      vi.useRealTimers()
    }
  })

  it('Select all selects the whole log', async () => {
    const { installLog } = await import('@/shared/log/log')
    installLog('9.9.9')
    button('Settings').click()
    button('Select all', sheet()).click()
    const area = $<HTMLTextAreaElement>('#logText')
    expect(area.value).toContain('Walkie 9.9.9')
    expect(area.selectionStart).toBe(0)
    expect(area.selectionEnd).toBe(area.value.length)
  })
})
