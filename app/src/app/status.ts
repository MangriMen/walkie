// The two status texts derived from the state: the glasses header (one line) and the phone status line.
import { cryptoInfo } from '../room/crypto'
import { type Key, lang, t, tr } from '../shared/i18n'
import { langLabel } from '../speech/label'
import { speech } from './speechSettings'
import type { Phase } from '../speech/ptt'
import { setNotice, setStatus } from '../ui'
import { limitNow, msg, roomLeftNow, roomLow, state, type Msg } from './state'

const NOTE_MS = 5000

export interface StatusDeps {
  phase(): Phase
  /** Something the glasses header shows changed. */
  redrawGlasses(): void
}

/** "1.8 s" / "1,8 с" */
const secondsText = (ms: number) => `${(ms / 1000).toFixed(1)} ${t('secShort')}`.replace('.', lang() === 'ru' ? ',' : '.')

export function createStatus(d: StatusDeps) {
  let noteTimer = 0

  /** The glasses header. Derived from the state, so a reconnect cannot overwrite "listening…". */
  function header(): string {
    const { room, roomLabel, conn, note } = state
    if (!room) return t('noRoom')
    const label = `#${roomLabel}`
    const phase = d.phase()
    if (phase === 'rec') return `${label} ${t('gListening')}`
    if (phase === 'stt') return `${label} ${t('gTranscribing')}`
    if (conn === 'ok') {
      if (limitNow()) return `${label} ${t(`g.${limitNow()}` as Key)}` // the short form: the full text does not fit the header
      const model = speech.model
      const hint = note || (model ? t('tapToTalk') : t('pickOnPhone'))
      const left = !note && roomLow() ? ` · ${t('gLeft', { n: roomLeftNow() })}` : '' // next to the hint, not instead of it
      return `${label} ${model ? `${langLabel(model)} · ` : ''}${hint}${left}`
    }
    return `${label} ${conn === 'connecting' ? t('gConnecting') : msg(conn)}`
  }

  /** " · crypto: slow (4.2 s)" only when the key derivation fell back to the slow JS path; the normal case is not worth a line. */
  function cryptoLine(): string {
    const info = cryptoInfo()
    return info && info.path !== 'fast' && info.ms >= 3000
      ? `${t('crypto', { path: t('cryptoSlow') })} (${secondsText(info.ms)})`
      : ''
  }

  /** The glasses' battery for the right end of the header ("85%", "+85%" while charging); '' = not told. */
  function corner(): string {
    return state.battery < 0 ? '' : `${state.charging ? '+' : ''}${state.battery}%`
  }

  /** "1234 messages left today" once the relay has said so. */
  function quotaLine(): string {
    const left = roomLeftNow()
    return left >= 0 ? t('leftToday', { n: left }) : ''
  }

  function batteryLine(): string {
    return state.battery < 0 ? '' : t(state.charging ? 'glassesCharging' : 'glassesBattery', { n: state.battery })
  }

  /** The phone status line (outside a room: the notice under the join form). */
  function update() {
    const { room, conn, error, joinNotice, roomLabel, members } = state
    if (!room) return setNotice(msg(joinNotice || error))
    const phase = d.phase()
    const check = roomLabel === '…' ? '' : roomLabel // '…' = the key is still being derived
    // The dot says the state; the line under the code says why, when there is something to say.
    if (phase === 'rec') setStatus('listening', t('recording'), check)
    else if (phase === 'stt') setStatus('connecting', t('transcribing'), check)
    else if (error) setStatus('error', msg(error), check)
    else if (conn === 'ok' && limitNow()) setStatus('error', tr(limitNow()), check)
    else if (conn === 'ok')
      setStatus(
        'paused',
        [members === 1 ? t('onlyYou') : '', quotaLine(), batteryLine(), cryptoLine()].filter(Boolean).join(' · '),
        check,
      )
    else if (conn === 'connecting') setStatus('connecting', t('connecting'), check)
    else setStatus('error', msg(conn) || t('reconnecting'), check)
  }

  /** Redraws the phone status and the glasses header, keeping the header note. */
  function refresh() {
    update()
    d.redrawGlasses()
  }

  /** Changes the state and redraws both. The header note is cleared unless given, and by itself after a few seconds. */
  function set(patch: { conn?: Msg; note?: string }) {
    state.conn = patch.conn ?? state.conn
    state.note = patch.note ?? ''
    clearTimeout(noteTimer)
    if (state.note) noteTimer = window.setTimeout(() => set({}), NOTE_MS)
    refresh()
  }

  return { header, corner, update, refresh, set }
}

export type Status = ReturnType<typeof createStatus>
