// The settings sheet: the language, the time format, the mark for new messages while the text is hidden, the log,
// and Leave room (in a room only).
import { createSignal } from 'solid-js'
import { getAlertPref, setAlertPref } from '../../shared/alert'
import { type ClockPref, type LangPref, getClockPref, getLangPref, setClockPref, setLangPref } from '../../shared/i18n'
import { logText } from '../../shared/log'
import { createCopied } from '../components/copied'
import { Seg } from '../components/Seg'
import { Sheet, type SheetControl } from '../components/Sheet'
import { copyText } from '../dom'
import { t, worded } from '../text'

export function Settings(props: { control: SheetControl; inRoom: boolean; onLeave(): void }) {
  const [alert, setAlert] = createSignal(getAlertPref())

  function pickAlert(on: boolean) {
    setAlertPref(on)
    setAlert(on)
  }

  function leave() {
    props.control.close()
    props.onLeave()
  }

  return (
    <Sheet control={props.control} id="settings" titleId="settingsTitle" title={t('settings')}>
      <Seg<LangPref>
        label={t('language')}
        value={worded(getLangPref)}
        options={[
          { value: 'auto', label: t('auto') },
          { value: 'en', label: 'English' },
          { value: 'ru', label: 'Русский' },
        ]}
        onPick={setLangPref}
      />
      <Seg<ClockPref>
        label={t('clock')}
        value={worded(getClockPref)}
        options={[
          { value: 'auto', label: t('auto') },
          { value: '12', label: t('h12') },
          { value: '24', label: t('h24') },
        ]}
        onPick={setClockPref}
      />
      <Seg
        label={t('hiddenAlert')}
        value={alert() ? 'on' : 'off'}
        options={[
          { value: 'on', label: t('on') },
          { value: 'off', label: t('off') },
        ]}
        onPick={v => pickAlert(v === 'on')}
      />
      <Log />
      <button id="leaveSettings" type="button" class="danger-row" hidden={!props.inRoom} onClick={leave}>
        {t('leaveRoom')}
      </button>
    </Sheet>
  )
}

/** The last lines of the console, for a bug report: filled when opened, copied or selected as they are then. */
function Log() {
  const [copied, confirm] = createCopied()
  let area!: HTMLTextAreaElement

  function fill() {
    area.value = logText()
    area.scrollTop = area.scrollHeight // the newest lines
  }

  async function copy() {
    fill()

    if (await copyText(area.value, () => area.select())) {
      confirm()
    }
  }

  function selectAll() {
    fill()
    area.focus()
    area.select()
    area.setSelectionRange(0, area.value.length) // iOS needs the explicit range
  }

  return (
    <details id="logBox" class="adv" onToggle={e => e.currentTarget.open && fill()}>
      <summary>{t('logTitle')}</summary>
      <p class="sub">{t('logHint')}</p>
      <textarea id="logText" ref={el => (area = el)} readonly rows="8" spellcheck="false" aria-label={t('logTitle')} />
      <div class="room-share">
        <button id="logCopy" type="button" class="ghost small" onClick={copy}>
          {copied() ? t('copied') : t('copy')}
        </button>
        <button id="logSelect" type="button" class="ghost small" onClick={selectAll}>
          {t('selectAll')}
        </button>
      </div>
    </details>
  )
}
