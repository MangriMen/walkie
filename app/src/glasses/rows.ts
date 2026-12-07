// Text into display rows: wrapping by pixel width (the glasses font), cleaning of untrusted text, UTF-8 byte counts.
import { getTextWidth } from '@evenrealities/pretext'
import type { RelayMsg } from '../room/relay'

/** Padding of both text containers on the glasses. */
export const PAD = 4
// 12 px slack: our own line breaks must never be wrapped a second time by the firmware
export const INNER_W = 576 - 2 * PAD - 12

/** Breaks `text` into rows that fit `maxW` px: at spaces, a word wider than a row is cut by characters. */
export function wrap(text: string, maxW: number): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(' ')) {
      const joined = line ? `${line} ${word}` : word
      if (getTextWidth(joined) <= maxW) {
        line = joined
        continue
      }
      if (line) out.push(line)
      let rest = Array.from(word)
      while (rest.length > 1 && getTextWidth(rest.join('')) > maxW) {
        let n = 1
        while (n < rest.length - 1 && getTextWidth(rest.slice(0, n + 1).join('')) <= maxW) n++
        out.push(rest.slice(0, n).join(''))
        rest = rest.slice(n)
      }
      line = rest.join('')
    }
    out.push(line)
  }
  return out
}

/**
 * Text from other people is untrusted: tabs, carriage returns, other control characters and zero-width ones
 * measure 0 px, so a row of them has no length limit and would blow the write limit.
 * They become spaces; newlines are kept only where `keepNl` says so.
 */
// oxlint-disable-next-line no-control-regex -- control characters are the point
const CONTROL = /[\u0000-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g
// oxlint-disable-next-line no-control-regex -- control characters are the point
const CONTROL_KEEP_NL = /[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF]/g
const clean = (text: string, keepNl = false) => text.replace(keepNl ? CONTROL_KEEP_NL : CONTROL, ' ')

const rowsCache = new WeakMap<RelayMsg, string[]>()
export function rowsOf(m: RelayMsg): string[] {
  let rows = rowsCache.get(m)
  if (!rows) {
    const name = clean(m.name).slice(0, 10)
    rows = wrap(`${name}: ${clean(m.text, true)}`, INNER_W)
    rowsCache.set(m, rows)
  }
  return rows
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
