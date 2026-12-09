// WebSocket helpers of the Cloudflare relay: the per-socket attachment, sending and closing that never throw, and
// the 101 answer to an upgrade (accepted, or refused in a way the app can show).
import { type KeyCheck, pickProtocol } from '../../relay-core/src/entry.ts'
import { type Att, errorFrame } from '../../relay-core/src/protocol.ts'

/** Per-socket state in the WebSocket attachment (survives hibernation). */
export interface Sock extends Att {
  room: string
  ip?: string // ip key, for the message budget (missing in attachments of older versions: no budget)
  key?: KeyCheck
  seen: number // ms of the last frame that reached the object (pings are answered without it: see Room.sweep)
  since: number // ms since the socket is not in the room (opened, or left)
  dead?: boolean // closed by the relay; ignored until the runtime lets go of it
}

export const send = (ws: WebSocket, o: unknown) => {
  try {
    ws.send(JSON.stringify(o))
  } catch {
    // socket already closed
  }
}

export const closeQuietly = (ws: WebSocket, code: number, reason: string) => {
  try {
    ws.close(code, reason)
  } catch {
    // already closed
  }
}

/** The 101 response handing `client` over. Another version still gets its handshake through (then a readable
 *  refusal); never a k.* subprotocol (the key) in the answer. */
export function upgraded(client: WebSocket, offered: string[]): Response {
  const protocol = pickProtocol(offered)

  return new Response(null, {
    status: 101,
    webSocket: client,
    headers: protocol ? { 'Sec-WebSocket-Protocol': protocol } : undefined,
  })
}

/** Refuse in a way the app can show: a browser sees only "1006" for an HTTP error before the upgrade, so the
 *  socket is accepted, told why, and closed (the Node relay does the same). */
export function refuse(offered: string[], message: string, code: number): Response {
  const [client, server] = Object.values(new WebSocketPair())
  server.accept()
  server.send(JSON.stringify(errorFrame(message)))
  server.close(code, message)

  return upgraded(client, offered)
}
