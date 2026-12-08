// Text into display rows: wrapping by pixel width (the glasses font), cleaning of untrusted text, UTF-8 byte counts.
import { getTextWidth } from '@evenrealities/pretext'
import type { RelayMsg } from '../shared/types'
import { clockText } from '../shared/i18n'

/** Padding of both text containers on the glasses. */
export const PAD = 4
// 12 px slack: our own line breaks must never be wrapped a second time by the firmware
export const INNER_W = 576 - 2 * PAD - 12

/** Spaces in front of every row of a message but the first: the eye finds where a message starts. */
const INDENT = 2

/**
 * Breaks `text` into rows that fit `maxW` px: at spaces, a word wider than a row is cut by characters.
 * With `indent` spaces, every row but the first starts with them (and has that much less room).
 */
export function wrap(text: string, maxW: number, indent = 0): string[] {
  const out: string[] = []
  const pad = ' '.repeat(indent)
  const padW = indent * getTextWidth(' ')
  const room = () => (out.length ? maxW - padW : maxW) // the row being built is number out.length
  const push = (line: string) => out.push(out.length && line ? pad + line : line)
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) {
      const joined = line ? `${line} ${word}` : word
      if (getTextWidth(joined) <= room()) {
        line = joined
        continue
      }
      if (line) push(line)
      let rest = Array.from(word)
      while (rest.length > 1 && getTextWidth(rest.join('')) > room()) {
        let n = 1
        while (n < rest.length - 1 && getTextWidth(rest.slice(0, n + 1).join('')) <= room()) n++
        push(rest.slice(0, n).join(''))
        rest = rest.slice(n)
      }
      line = rest.join('')
    }
    push(line)
  }
  return out
}

/**
 * Text from other people is untrusted: tabs, carriage returns, other control characters and zero-width ones
 * measure 0 px, so a row of them has no length limit and would blow the write limit.
 * They become spaces; newlines are kept only where `keepNl` says so.
 */
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const CONTROL_KEEP_NL = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const clean = (text: string, keepNl = false) => text.replace(keepNl ? CONTROL_KEEP_NL : CONTROL, ' ')

// The clock is part of the rows, so a change of the time format must not serve rows built with the old one.
// The time is shown only when the minute differs from the message before (`prev`): the same minute leaves the room to the text.
const rowsCache = new WeakMap<RelayMsg, { time: string; shown: boolean; rows: string[] }>()
export function rowsOf(m: RelayMsg, prev?: RelayMsg): string[] {
  const time = clockText(m.ts)
  const shown = !prev || clockText(prev.ts) !== time
  let hit = rowsCache.get(m)
  if (!hit || hit.time !== time || hit.shown !== shown) {
    const name = clean(m.name).slice(0, 10)
    hit = { time, shown, rows: wrap(`${shown ? `${time} ` : ''}${name}: ${clean(m.text, true)}`, INNER_W, INDENT) }
    rowsCache.set(m, hit)
  }
  return hit.rows
}

const encoder = new TextEncoder()
export const bytes = (text: string) => encoder.encode(text).length
/** `text` cut (by whole characters) to at most `max` UTF-8 bytes. */
export function cutBytes(text: string, max: number): string {
  let used = 0
  let out = ''
  for (const ch of text) {
    used += bytes(ch)
    if (used > max) break
    out += ch
  }
  return out
}
