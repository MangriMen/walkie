// @vitest-environment happy-dom
// The speech model sheet (app/ui/screens/Models.tsx through app/ui): the chip in the bar, the first-run choices, the model list
// (choose, download, progress, cancel, delete), the Whisper language, the note line, and finding more models.
// No network: the app side (the speech intents) is a stub.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import { BUILTIN } from '../src/features/speech/api/modelStore'
import {
  $,
  button,
  buttons,
  mount,
  pressEnter,
  radio,
  redraw,
  settle,
  typeInto,
  visible,
  type Ui,
} from './ui-dom'

type Rows = Parameters<Ui['speech']['show']>[0]
type Row = Rows[number]
type Found = { repo: string; added: boolean }

/** The built-in catalog as the app passes it, with per-model changes. */
const rows = (changes: Record<string, Partial<Row>> = {}): Rows =>
  BUILTIN.map(m => ({
    id: m.id,
    lang: m.lang,
    title: m.title,
    note: m.note,
    bytes: m.bytes,
    installed: false,
    progress: null,
    ...changes[m.id],
  }))

let ui: Ui
let h: {
  select: Mock<(id: string) => void>
  pick: Mock<(id: string) => void>
  download: Mock<(id: string) => void>
  remove: Mock<(id: string) => void>
  cancel: Mock<(id: string) => void>
  setLang: Mock<(id: string) => void>
  search: Mock<(q: string) => Promise<Found[]>>
  add: Mock<(repo: string) => Promise<void>>
}

beforeEach(async () => {
  h = {
    select: vi.fn<(id: string) => void>(),
    pick: vi.fn<(id: string) => void>(),
    download: vi.fn<(id: string) => void>(),
    remove: vi.fn<(id: string) => void>(),
    cancel: vi.fn<(id: string) => void>(),
    setLang: vi.fn<(id: string) => void>(),
    search: vi.fn(async (_q: string): Promise<Found[]> => []),
    add: vi.fn(async (_repo: string) => {}),
  }

  ui = await mount({ intents: { speech: h } })
})

afterEach(() => vi.useRealTimers())

const sheet = () => $<HTMLDialogElement>('#sheet')
const chip = () => button('Speech recognition settings')
// contract: a model row carries data-id
const row = (id: string) => $(`#speechRows [data-id="${id}"]`)
const headings = () => [...$('#speechRows').querySelectorAll('h3')].map(e => e.textContent)
// the size keeps its unit on the same line (a no-break space), as in the model rows
const WELCOME_RU = /^Русский.*GigaAM v4 · 247\u00a0MB · best quality$/

describe('first run (no model chosen)', () => {
  it('the chip says Choose, the sheet opens by itself with three big choices', () => {
    ui.speech.show(rows(), null, '', null)
    expect(chip().textContent).toContain('Choose')
    expect(sheet().open).toBe(true)
    expect($('#sheetTitle').textContent).toBe('Speech recognition')
    expect(sheet().textContent).toContain('Which language will you speak?')
    expect(visible(button(WELCOME_RU))).toBe(true)
    expect(visible(button(/^English.*Zipformer small · 28\u00a0MB · fast$/))).toBe(true)
    expect(visible(button(/^Other languages.*Whisper base · 161\u00a0MB$/))).toBe(true)
    expect(sheet().textContent).toContain('More models below.')
  })

  it('a choice picks that model (choose and download in one tap)', () => {
    ui.speech.show(rows(), null, '', null)
    button(WELCOME_RU).click()
    expect(h.pick).toHaveBeenCalledWith('gigaam-v4')
    button(/^Other languages/).click()
    expect(h.pick).toHaveBeenLastCalledWith('whisper-base')
    expect(h.select).not.toHaveBeenCalled()
  })

  it('a choice whose model is not in the list is left out', () => {
    ui.speech.show(
      rows().filter(r => r.id !== 'en-small'),
      null,
      '',
      null,
    )

    expect(buttons(/^English.*fast$/)).toHaveLength(0)
    expect(buttons(WELCOME_RU)).toHaveLength(1)
  })

  it('the sheet opens by itself only once: closed by the user, it stays closed on the next update', () => {
    ui.speech.show(rows(), null, '', null)
    button('Close', sheet()).click()
    expect(sheet().open).toBe(false)
    ui.speech.show(rows(), null, '', null)
    expect(sheet().open).toBe(false)
    chip().click()
    expect(sheet().open).toBe(true)
  })

  it('a chosen model that is not on the phone yet also opens the sheet, without the first-run choices', () => {
    ui.speech.show(rows(), 'gigaam-v4', '', null)
    expect(sheet().open).toBe(true)
    expect(chip().textContent).toContain('RU')
    expect(sheet().textContent).not.toContain('Which language will you speak?')
  })
})

describe('the model list', () => {
  const ready = () => rows({ 'gigaam-v4': { installed: true }, 'ru-small': { installed: true } })

  it('a chosen installed model: the chip shows its language, the sheet stays closed until the chip is tapped', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    expect(chip().textContent).toContain('RU')
    expect(chip().textContent).not.toContain('Choose')
    expect(sheet().open).toBe(false)
    chip().click()
    expect(sheet().open).toBe(true)
  })

  it('a Whisper model shows AUTO on the chip', () => {
    ui.speech.show(rows({ 'whisper-base': { installed: true } }), 'whisper-base', '', '')
    expect(chip().textContent).toContain('AUTO')
  })

  it('models are grouped by language, in the order they come', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    expect(headings()).toEqual(['Русский', 'English', 'Many languages'])
  })

  it('installed models are radios: the active one is checked and "In use", the others "Ready"; a tap selects', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    const active = $('[role="radio"]', row('gigaam-v4'))
    const other = $('[role="radio"]', row('ru-small'))
    expect(active.getAttribute('aria-checked')).toBe('true')
    expect(other.getAttribute('aria-checked')).toBe('false')
    expect(row('gigaam-v4').textContent).toContain('In use')
    expect(row('ru-small').textContent).toContain('Ready')
    other.click()
    expect(h.select).toHaveBeenCalledWith('ru-small')
  })

  it('a row shows the title and a note: our wording, the size, and a RAM warning for big models', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    expect(row('gigaam-v4').textContent).toContain('GigaAM v4')

    // the size keeps its unit on the same line (a no-break space)
    expect(row('gigaam-v4').textContent).toContain(
      'Best: punctuation, numbers in digits, English words in Latin · 247 MB · uses lots of RAM',
    )

    expect(row('ru-small').textContent).toContain('Fast, no punctuation · 27 MB')
    expect(row('ru-small').textContent).not.toContain('RAM')
  })

  it('an added model: the repo note without " · Hugging Face", the group by its language code', () => {
    const custom: Row = {
      id: 'hf:owner/de-model',
      lang: 'de',
      title: 'de-model',
      note: 'German transducer · Hugging Face',
      bytes: 5e6,
      installed: false,
      progress: null,
    }
    ui.speech.show([...ready(), custom], 'gigaam-v4', '', null)
    expect(headings()).toContain('DE')
    expect(row('hf:owner/de-model').textContent).toContain('German transducer · 5 MB')
  })

  it('a model not on the phone offers Download, and is not a radio', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    expect(row('vosk-ru').querySelector('[role="radio"]')).toBeNull()
    button('Download', row('vosk-ru')).click()
    expect(h.download).toHaveBeenCalledWith('vosk-ru')
    expect(h.select).not.toHaveBeenCalled()
  })

  it('a download in progress: a progress bar, the MB so far, and Cancel', () => {
    ui.speech.show(rows({ 'vosk-ru': { progress: 0.25 } }), 'gigaam-v4', '', null)
    const bar = $('[role="progressbar"]', row('vosk-ru'))
    expect(bar.getAttribute('aria-valuenow')).toBe('25')
    expect(bar.getAttribute('aria-valuemin')).toBe('0')
    expect(bar.getAttribute('aria-valuemax')).toBe('100')
    expect(row('vosk-ru').textContent).toContain('Downloading 18 of 72 MB') // a no-break space before MB
    expect(buttons('Download', row('vosk-ru'))).toHaveLength(0)
    button('Cancel', row('vosk-ru')).click()
    expect(h.cancel).toHaveBeenCalledWith('vosk-ru')
  })

  it('speech.progress moves the bar and the text of that row only', () => {
    ui.speech.show(rows({ 'vosk-ru': { progress: 0.25 } }), 'gigaam-v4', '', null)
    ui.speech.progress('vosk-ru', 0.5)
    expect($('[role="progressbar"]', row('vosk-ru')).getAttribute('aria-valuenow')).toBe('50')
    expect(row('vosk-ru').textContent).toContain('Downloading 36 of 72 MB')
    // a row that shows no download is left alone
    ui.speech.progress('ru-small', 0.5)
    expect(row('ru-small').querySelector('[role="progressbar"]')).toBeNull()
    expect(row('ru-small').textContent).not.toContain('Downloading')
    ui.speech.progress('no-such-model', 0.5)
  })

  it('delete takes two taps: the first asks "Delete?", the second deletes', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    const del = button('Delete GigaAM v4')
    del.click()
    redraw()
    expect(h.remove).not.toHaveBeenCalled()
    expect(del.textContent).toBe('Delete?')
    del.click()
    expect(h.remove).toHaveBeenCalledWith('gigaam-v4')
  })

  it('an armed delete goes back to the icon after 3 s', () => {
    vi.useFakeTimers()
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    const del = button('Delete Zipformer small')
    del.click()
    vi.advanceTimersByTime(3000)
    redraw()
    expect(del.textContent).toBe('')
    expect(del.querySelector('svg')).not.toBeNull()
    del.click()
    expect(h.remove).not.toHaveBeenCalled()
  })

  // Was a bug: the confirmation stayed armed after the second tap, so a third tap within 3 s deleted again.
  it('one confirmation deletes once: a third tap asks again', () => {
    vi.useFakeTimers()
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    const del = button('Delete GigaAM v4')
    del.click()
    del.click()
    expect(h.remove).toHaveBeenCalledTimes(1)
    redraw()
    expect(del.textContent).toBe('')
    del.click()
    expect(h.remove).toHaveBeenCalledTimes(1)
    redraw()
    expect(del.textContent).toBe('Delete?')
  })

  // Was a bug: the 3 s timer of an armed delete outlived its row (no cleanup).
  it('an armed delete whose row goes away leaves no timer behind', () => {
    vi.useFakeTimers()
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    const before = vi.getTimerCount()
    button('Delete Zipformer small').click()
    expect(vi.getTimerCount()).toBe(before + 1)
    ui.speech.show(rows({ 'gigaam-v4': { installed: true } }), 'gigaam-v4', '', null)
    redraw()
    expect(buttons('Delete Zipformer small')).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(before)
  })

  it('the note line under the list shows an error and clears', () => {
    ui.speech.show(ready(), 'gigaam-v4', 'Model failed to load', null)
    expect($('#speechNote').textContent).toBe('Model failed to load')
    expect($('#speechNote').classList.contains('err')).toBe(true) // contract
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    expect($('#speechNote').textContent).toBe('')
    expect($('#speechNote').classList.contains('err')).toBe(false)
  })

  it('a new list replaces the old one', () => {
    ui.speech.show(ready(), 'gigaam-v4', '', null)
    ui.speech.show(ready().slice(0, 2), 'gigaam-v4', '', null)
    expect($('#speechRows').querySelectorAll('[data-id]')).toHaveLength(2)
    expect(headings()).toEqual(['Русский'])
  })
})

describe('the Whisper language', () => {
  const whisper = () => rows({ 'whisper-base': { installed: true } })

  it('hidden for other models (null)', () => {
    ui.speech.show(whisper(), 'gigaam-v4', '', null)
    expect(visible($('#whisperLang'))).toBe(false)
  })

  it('shown for Whisper with the current choice checked; a tap sets it', () => {
    ui.speech.show(whisper(), 'whisper-base', '', '')
    chip().click()
    expect(visible($('#whisperLang'))).toBe(true)
    expect(radio('Whisper language', 'Auto').getAttribute('aria-checked')).toBe('true')
    expect(radio('Whisper language', 'Русский').getAttribute('aria-checked')).toBe('false')
    radio('Whisper language', 'Русский').click()
    expect(h.setLang).toHaveBeenCalledWith('ru')
    radio('Whisper language', 'Auto').click()
    expect(h.setLang).toHaveBeenLastCalledWith('')

    ui.speech.show(whisper(), 'whisper-base', '', 'en')
    expect(radio('Whisper language', 'English').getAttribute('aria-checked')).toBe('true')
    expect(radio('Whisper language', 'Auto').getAttribute('aria-checked')).toBe('false')
  })
})

describe('finding more models', () => {
  const query = () => $<HTMLInputElement>('#findQ')
  const note = () => $('#findNote')

  const search = (q: string) => {
    typeInto(query(), q)
    button('Search').click()
  }

  it('says where models come from before any search', () => {
    expect(query().placeholder).toBe('Name or Hugging Face link')

    expect(note().textContent).toBe(
      'Models come from Hugging Face (sherpa-onnx format) and need internet.',
    )
  })

  it('a name is searched; each repo found has Add, or a disabled Added', async () => {
    h.search.mockResolvedValue([
      { repo: 'csukuangfj/sherpa-onnx-whisper-small', added: false },
      { repo: 'csukuangfj/sherpa-onnx-whisper-tiny', added: true },
    ])

    search('  whisper ')
    expect(note().textContent).toBe('Searching…')
    await settle()
    expect(h.search).toHaveBeenCalledWith('whisper')
    expect($('#findRows').textContent).toContain('csukuangfj/sherpa-onnx-whisper-small')
    const rowsFound = [...$('#findRows').children] as HTMLElement[]
    expect(rowsFound).toHaveLength(2)
    expect(button('Add', rowsFound[0]).disabled).toBe(false)
    expect(button('Added', rowsFound[1]).disabled).toBe(true)
    expect(note().textContent).toBe('')

    button('Add', rowsFound[0]).click()
    expect(button('…', rowsFound[0]).disabled).toBe(true)
    await settle()
    expect(h.add).toHaveBeenCalledWith('csukuangfj/sherpa-onnx-whisper-small')
    expect(button('Added', rowsFound[0])).toBeTruthy()
  })

  it('Enter in the field searches too', async () => {
    typeInto(query(), 'zipformer')
    pressEnter(query())
    await settle()
    expect(h.search).toHaveBeenCalledWith('zipformer')
  })

  it('nothing found says so', async () => {
    search('nothing-like-this')
    await settle()
    expect(note().textContent).toBe('Nothing found.')
    expect(note().classList.contains('err')).toBe(false)
  })

  it('an empty field searches nothing', async () => {
    search('   ')
    await settle()
    expect(h.search).not.toHaveBeenCalled()
  })

  it('a repo name or a Hugging Face link is added directly, without a search', async () => {
    search('https://huggingface.co/owner/some-model/tree/main')
    await settle()
    expect(h.search).not.toHaveBeenCalled()
    expect(h.add).toHaveBeenCalledWith('owner/some-model')
    expect(note().textContent).toBe('Added to the list above.')
  })

  it('a link that is not a Hugging Face repo is refused', async () => {
    search('github.com/owner/repo')
    await settle()
    expect(h.add).not.toHaveBeenCalled()

    expect(note().textContent).toBe(
      'Not a Hugging Face repo: use owner/name or a huggingface.co link.',
    )

    expect(note().classList.contains('err')).toBe(true) // contract
  })

  it('a failed search or add shows the error', async () => {
    h.search.mockRejectedValueOnce(new Error('offline'))
    search('whisper')
    await settle()
    expect(note().textContent).toBe('offline')
    expect(note().classList.contains('err')).toBe(true)

    h.add.mockRejectedValueOnce(new Error('not a sherpa-onnx model'))
    search('owner/bad')
    await settle()
    expect(note().textContent).toBe('not a sherpa-onnx model')
  })

  it('a failed Add on a found repo gives the button back and names the repo in the error', async () => {
    h.search.mockResolvedValue([{ repo: 'owner/x', added: false }])
    h.add.mockRejectedValueOnce(new Error('too big'))
    search('x')
    await settle()
    const r = $('#findRows').children[0] as HTMLElement
    button('Add', r).click()
    await settle()
    expect(button('Add', r).disabled).toBe(false)
    expect(note().textContent).toBe('owner/x: too big')
    expect(note().classList.contains('err')).toBe(true)
  })

  it('a second search while one runs is ignored', async () => {
    let done!: (v: Found[]) => void
    h.search.mockImplementationOnce(() => new Promise(r => (done = r)))
    search('one')
    search('two')
    expect(h.search).toHaveBeenCalledTimes(1)
    done([])
    await settle()
    search('three')
    await settle()
    expect(h.search).toHaveBeenLastCalledWith('three')
  })

  it('the result line is worded again when the language changes', async () => {
    search('nothing-like-this')
    await settle()
    radio('Language', 'Русский').click()
    expect(note().textContent).toBe('Ничего не найдено.')
  })
})

describe('language', () => {
  it('the chip, the headings and the row words follow the language', async () => {
    ui = await mount({ uiLang: 'ru', intents: { speech: h } })
    ui.speech.show(rows({ 'gigaam-v4': { installed: true } }), 'gigaam-v4', '', null)
    expect(headings()).toEqual(['Русский', 'English', 'Многоязычные'])
    expect(row('gigaam-v4').textContent).toContain('Используется')
    expect(button('Скачать', row('vosk-ru'))).toBeTruthy()

    ui.speech.show(rows(), null, '', null)
    expect(button('Настройки распознавания речи').textContent).toContain('Выбрать')
  })
})
