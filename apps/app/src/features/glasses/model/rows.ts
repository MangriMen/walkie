// Text for the glasses by pixel width (the glasses font): wrapping into rows, one header line with a right end, cleaning
// of untrusted text, UTF-8 byte counts.
import { getTextWidth } from '@evenrealities/pretext'

import type { RelayMsg } from '@/features/messages'
import { clockText } from '@/shared/i18n'

// --- constants ---

/** The sender's name is cut to this many characters (code points, so an emoji is never split). */
const NAME_CHARS = 10

/** Padding of both text containers on the glasses. */
export const PAD = 4
// 12 px slack: our own line breaks must never be wrapped a second time by the firmware
export const INNER_W = 576 - 2 * PAD - 12

/** Spaces in front of every row of a message but the first: the eye finds where a message starts. */
const INDENT = 2

// Text from other people is untrusted: tabs, carriage returns, other control characters and zero-width ones measure
// 0 px, so a row of them has no length limit and would blow the write limit. They become spaces (clean()).
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const CONTROL_KEEP_NL = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

// The clock is part of the rows, so a change of the time format must not serve rows built with the old one.
const rowsCache = new WeakMap<RelayMsg, { time: string; shown: boolean; rows: string[] }>()

const encoder = new TextEncoder()

// --- wrapping ---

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

      if (line) {
        push(line)
      }

      line = cutWord(word, room, push)
    }

    push(line)
  }

  return out
}

/** Pushes the rows of a word wider than a row, cut by characters; returns the rest, which fits a row. */
function cutWord(word: string, room: () => number, push: (row: string) => void): string {
  let rest = Array.from(word)

  while (rest.length > 1 && getTextWidth(rest.join('')) > room()) {
    const n = fitting(rest, room())
    push(rest.slice(0, n).join(''))
    rest = rest.slice(n)
  }

  return rest.join('')
}

/** How many of `chars` fit `width` px: at least one, never all. */
function fitting(chars: string[], width: number): number {
  let n = 1

  while (n < chars.length - 1 && getTextWidth(chars.slice(0, n + 1).join('')) <= width) {
    n++
  }

  return n
}

// --- the rows of a message ---

/** Control characters become spaces; newlines are kept only where `keepNl` says so. */
const clean = (text: string, keepNl = false) =>
  text.replace(keepNl ? CONTROL_KEEP_NL : CONTROL, ' ')

/** The rows of `m`. The time is shown only when the minute differs from the message before (`prev`): the same minute leaves the room to the text. */
export function rowsOf(m: RelayMsg, prev?: RelayMsg): string[] {
  const time = clockText(m.ts)
  const shown = !prev || clockText(prev.ts) !== time
  const hit = rowsCache.get(m)

  if (hit && hit.time === time && hit.shown === shown) {
    return hit.rows
  }

  const name = Array.from(clean(m.name)).slice(0, NAME_CHARS).join('')
  const rows = wrap(`${shown ? `${time} ` : ''}${name}: ${clean(m.text, true)}`, INNER_W, INDENT)
  rowsCache.set(m, { time, shown, rows })

  return rows
}

// --- one header line ---

/** `left` and `right` in one line, `right` at the far end (spaces by pixel width); dropped when there is no room for it. */
export function rightAligned(left: string, right: string): string {
  const gap = Math.floor(
    (INNER_W - 4 - getTextWidth(left) - getTextWidth(right)) / getTextWidth(' '),
  )

  return gap >= 2 ? `${left}${' '.repeat(gap)}${right}` : left
}

/** `left` with the first of `rights` that has room at the far end (the most wanted first); `left` alone when none has. */
export function withRight(left: string, ...rights: string[]): string {
  for (const r of rights) {
    if (!r) {
      continue
    }

    const line = rightAligned(left, r)

    if (line !== left) {
      return line
    }
  }

  return left
}

// --- bytes ---

export const bytes = (text: string) => encoder.encode(text).length

/** `text` cut (by whole characters) to at most `max` UTF-8 bytes. */
export function cutBytes(text: string, max: number): string {
  let used = 0
  let out = ''

  for (const ch of text) {
    used += bytes(ch)

    if (used > max) {
      break
    }

    out += ch
  }

  return out
}
