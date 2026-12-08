import { clockText, t } from '../shared/i18n'
import { el } from './dom'

let feedEl: HTMLElement | undefined

/** Draws the messages; stays at the bottom if it was at the bottom. */
export function setFeed(msgs: { uid: number; name: string; text: string; ts: number }[], myUid: number) {
  feedEl ??= document.querySelector<HTMLElement>('#feed')!
  const stick = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 40
  feedEl.replaceChildren()
  if (!msgs.length) {
    const empty = el('div', 'empty')
    empty.append(el('p', '', t('emptyFeed')))
    feedEl.append(empty)
  }
  let prev: (typeof msgs)[number] | undefined
  for (const m of msgs) {
    const mine = m.uid === myUid
    const sameAuthor = prev && prev.uid === m.uid && prev.name === m.name && m.ts - prev.ts < 120
    const box = el('div', `msg${mine ? ' mine' : ''}${sameAuthor ? ' cont' : ''}`)
    if (!sameAuthor) {
      const who = el('div', 'who')
      who.append(el('span', '', mine ? t('you') : m.name), el('time', '', clockText(m.ts)))
      box.append(who)
    }
    box.append(el('div', 'txt', m.text))
    feedEl.append(box)
    prev = m
  }
  if (stick) feedEl.scrollTop = feedEl.scrollHeight
}
