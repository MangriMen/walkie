// @vitest-environment happy-dom
// The message feed on the phone (ui.showFeed): what is shown, in which order, whose messages are whose.
import { beforeEach, describe, expect, it } from 'vitest'

import { $, mount, type Ui } from './dom'

const ME = 7
const T0 = 1_700_000_000 // unix seconds

let ui: Ui

beforeEach(async () => {
  ui = await mount()
  ui.set({ room: 'K7M2-QX9R-ABCD-1234' })
})

// contract: one .msg per message, .mine on the user's own, .who for the author line (name and time)
const items = () => [...$('#feed').querySelectorAll<HTMLElement>('.msg')]
const author = (m: HTMLElement) => m.querySelector('.who span')?.textContent ?? null
const textOf = (m: HTMLElement) => m.querySelector('.txt')!.textContent

describe('showFeed', () => {
  it('an empty room says there are no messages yet', () => {
    ui.showFeed([], ME)
    expect(items()).toHaveLength(0)
    expect($('#feed').textContent).toBe('No messages yet.\nTap the glasses to talk.')
  })

  it('shows the messages in the given order, everyone by name (the user own too, never "You"), each with its time', () => {
    ui.showFeed(
      [
        { uid: 1, name: 'Anna', text: 'first', ts: T0 },
        { uid: ME, name: 'Me', text: 'second', ts: T0 + 600 },
        { uid: 2, name: 'Boris', text: 'third', ts: T0 + 1200 },
      ],
      ME,
    )

    const list = items()
    expect(list.map(textOf)).toEqual(['first', 'second', 'third'])
    expect(list.map(author)).toEqual(['Anna', 'Me', 'Boris'])
    expect(list.map(m => m.classList.contains('mine'))).toEqual([false, true, false])

    for (const m of list) {
      expect(m.querySelector('time')!.textContent).toMatch(/\d{1,2}:\d{2}/)
    }

    expect($('#feed').textContent).not.toContain('No messages yet')
  })

  it('the author line is left out for the same author within two minutes', () => {
    ui.showFeed(
      [
        { uid: 1, name: 'Anna', text: 'a1', ts: T0 },
        { uid: 1, name: 'Anna', text: 'a2', ts: T0 + 30 },
        { uid: 1, name: 'Anna', text: 'a3', ts: T0 + 30 + 120 }, // two minutes after a2: a new line
        { uid: 2, name: 'Boris', text: 'b1', ts: T0 + 160 },
        { uid: 1, name: 'Anna', text: 'a4', ts: T0 + 170 }, // someone spoke in between
        { uid: 1, name: 'Anna (2)', text: 'a5', ts: T0 + 175 }, // same uid, another name: another person on the same id
      ],
      ME,
    )

    expect(items().map(author)).toEqual(['Anna', null, 'Anna', 'Boris', 'Anna', 'Anna (2)'])
  })

  it('a new call replaces the feed', () => {
    ui.showFeed([{ uid: 1, name: 'Anna', text: 'old', ts: T0 }], ME)
    ui.showFeed([{ uid: 2, name: 'Boris', text: 'new', ts: T0 + 1 }], ME)
    expect(items().map(textOf)).toEqual(['new'])
    ui.showFeed([], ME)
    expect(items()).toHaveLength(0)
  })

  it('message text and names are text, never markup', () => {
    ui.showFeed(
      [{ uid: 1, name: '<i>x</i>', text: '<img src=x onerror=alert(1)><b>bold</b>', ts: T0 }],
      ME,
    )

    const [m] = items()
    expect(textOf(m)).toBe('<img src=x onerror=alert(1)><b>bold</b>')
    expect(author(m)).toBe('<i>x</i>')
    expect($('#feed').querySelector('img, b, i')).toBeNull()
  })

  it('the words follow the language', async () => {
    ui = await mount({ uiLang: 'ru' })
    ui.showFeed([], ME)
    expect($('#feed').textContent).toBe('Сообщений пока нет.\nКоснитесь очков и говорите.')
    ui.showFeed([{ uid: ME, name: 'Me', text: 'x', ts: T0 }], ME)
    expect(author(items()[0])).toBe('Me')
  })
})
