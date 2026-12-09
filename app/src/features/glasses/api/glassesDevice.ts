// The glasses as a device, as far as the store needs them: the page they show and their battery.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

import { type AppStore, withError } from '@/features/status'
import { lang, t } from '@/shared/i18n'

import { glassesMenu } from '../model/events'
import { createPage } from '../model/page'

/** What the glasses report about their battery (getDeviceInfo().status, onDeviceStatusChanged). */
type Power = { batteryLevel?: number; isCharging?: boolean } | null | undefined

/**
 * Builds the glasses page (the header and the menu); when it fails, the phone status line says so. Returns the
 * language the menu is labelled in: it is fixed when the page is built (see followLanguage in app/redraw.ts).
 */
export async function openPage(bridge: EvenAppBridge, store: AppStore): Promise<string> {
  const menuLang = lang()
  const ok = await createPage(bridge, t('noRoom'), glassesMenu())

  if (!ok) {
    store.set(withError(store.get(), 'page', () => t('pageError')))
  }

  return menuLang
}

/** Keeps the glasses' battery in the store: read now and whenever the glasses report it. Returns the function that stops it. */
export function followBattery(bridge: EvenAppBridge, store: AppStore): () => void {
  function take(p: Power) {
    const level = p?.batteryLevel

    // Not told: the glasses sent no level.
    if (typeof level !== 'number' || !Number.isFinite(level)) {
      return
    }

    store.set({
      battery: Math.max(0, Math.min(100, Math.round(level))),
      charging: p?.isCharging === true,
    })
  }

  void bridge.getDeviceInfo().then(
    info => take(info?.status),
    () => {},
  )

  return bridge.onDeviceStatusChanged(take)
}
