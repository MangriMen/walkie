// Whether the glasses header flashes when a message arrives while the text is hidden: a per-device preference.
import { load, save } from '@/shared/utils'

let on = load('hiddenAlert') !== '0'

export const getAlertPref = () => on

export function setAlertPref(v: boolean) {
  on = v
  save('hiddenAlert', v ? '1' : '0')
}
