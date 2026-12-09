// What the room takes from the phone's forms: the join form (checked before joining; the secret can be scanned from a
// photo) and the typed message (put back into the field when the relay refuses it).
import type { AppImageAsset, EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { KEY_RE } from 'walkie-relay-core/protocol'

import type { Msg } from '@/features/status'
import { t } from '@/shared/i18n'

import { checkRelayUrl, relayUrl } from '../api/relay'
import { scanPhoto } from '../api/scan'

/** The longest access key KEY_RE takes (packages/relay-core/src/protocol.ts): the key field stops there. */
export const KEY_MAX = 64

/** The room secret in a photo: null = none found (the hint says so), undefined = no photo (the user cancelled). */
export type PhotoScan = () => Promise<string | null | undefined>

export interface Draft {
  /** A typed message has just been sent. */
  keep(text: string): void
  /**
   * The relay refused the say `part`: the kept text if `part` is it (or a part of it) and it was sent less than 10 s
   * ago, else ''. Forgotten then; a refused transcript leaves it kept.
   */
  take(part: string): string
}

// A refusal later than this is not about the typed message any more: the field may hold something else by now.
const DRAFT_MS = 10000

/** Why the join form cannot be used ('' = it can): the server address, then the access key. */
export function formNotice({ server, key }: JoinForm): Msg {
  if (!checkRelayUrl(relayUrl(server))) {
    return () => t('badServer')
  }

  if (key && !KEY_RE.test(key)) {
    return () => t('badKey')
  }

  return ''
}

/** "Scan QR" and "From photo" on the join screen: the secret in a photo from the camera or from the album. */
export function photoScans(bridge: EvenAppBridge): { camera: PhotoScan; album: PhotoScan } {
  async function scan(take: () => Promise<AppImageAsset | null>) {
    const photo = await take()

    return photo ? scanPhoto(photo.mimeType, photo.base64) : undefined
  }

  return {
    camera: () => scan(() => bridge.captureImageFromCamera()),
    album: () => scan(() => bridge.pickImageFromAlbum()), // a screenshot of the QR code sent by a friend
  }
}

/** The last typed message, for 10 s after it was sent. */
export function createDraft(): Draft {
  let typed = { text: '', at: 0 }

  return {
    keep(text) {
      typed = { text, at: Date.now() }
    },

    take(part) {
      const { text, at } = typed

      if (!part || !text.includes(part)) {
        return '' // another say was refused (a transcript): the typed message may still go through
      }

      typed = { text: '', at: 0 }

      return Date.now() - at < DRAFT_MS ? text : ''
    },
  }
}

/** The join form on the phone: the relay address ('' = the default one) and its access key ('' = none), as typed. */
export interface JoinForm {
  server: string
  key: string
}
