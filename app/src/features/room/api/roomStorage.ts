// What the room keeps in the bridge storage: the server address and the access key (kept on their own, so they survive
// Leave and are filled in at the next start even without a saved room), and the room to rejoin at the next start.
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

import { queued } from '@/platform/bridge'

import type { JoinForm } from '../model/roomForm'

/** What was saved ('' = nothing). */
export interface SavedRoom extends JoinForm {
  room: string
}

export type RoomStorage = ReturnType<typeof createRoomStorage>

export function createRoomStorage(bridge: EvenAppBridge) {
  // The bridge calls go through the one queue (platform/bridge.ts): they must not overlap a page update.
  const write = (name: string, value: string) =>
    void queued(() => bridge.setLocalStorage(name, value))
  const read = async (name: string) => (await queued(() => bridge.getLocalStorage(name))) || ''

  return {
    saveForm({ server, key }: JoinForm) {
      write('server', server)
      write('relayKey', key)
    },

    /** The room to rejoin at the next start ('' = none). */
    saveRoom(code: string) {
      write('room', code)
    },

    /** What was saved; null = the bridge storage cannot be read (logged). */
    async load(): Promise<SavedRoom | null> {
      try {
        const server = await read('server')
        const key = await read('relayKey')
        const room = await read('room')

        return { server, key, room }
      } catch (err) {
        console.error('getLocalStorage failed:', err)

        return null
      }
    },
  }
}
