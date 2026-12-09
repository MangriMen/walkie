// The room side of the per-IP message budget: a socket spends its budget locally (packages/relay-core/src/room.ts) and its
// pending messages go to the IP's Gate every BUDGET_SYNC messages, when the known budget is spent and on close;
// the fresh budget comes back. One Gate request per BUDGET_SYNC messages instead of one per message.
// Accuracy: an IP with k sockets open at once can exceed its budget by about BUDGET_SYNC·k; a socket that dies
// together with its room object (a deploy) loses up to BUDGET_SYNC-1 messages not yet reported.
import { utcDay } from 'walkie-relay-core/limits'

import type { Env } from './config.ts'
import { gateFor } from './gate.ts'
import type { Sock } from './sockets.ts'

/** `n` messages of the socket's IP to the Gate; the IP's budget left, or null if the Gate could not be asked. */
export async function report(env: Env, a: Sock, n = a.pend ?? 0): Promise<number | null> {
  if (!n || !a.ip) {
    return null
  }

  try {
    return await gateFor(env, a.ip).spend(a.ip, n, a.key ?? 'open')
  } catch {
    return null
  }
}

/** Reports the socket's pending messages to its IP's Gate and takes the fresh budget back. Other frames may run
 *  while this waits, so the attachment is read again afterwards and only the budget fields are changed. */
export async function sync(env: Env, ws: WebSocket, a: Sock) {
  const n = a.pend ?? 0
  ws.serializeAttachment({ ...a, pend: 0 })
  const left = await report(env, a, n)

  try {
    const cur = ws.deserializeAttachment() as Sock | null

    if (!cur || cur.dead) {
      return
    }

    const pend = cur.pend ?? 0

    ws.serializeAttachment(
      left === null
        ? { ...cur, pend: pend + n, left: Math.max(cur.left ?? 1, 1) } // Gate unreachable: retry with the next message
        : { ...cur, left: left - pend, day: utcDay(Date.now()) },
    )
  } catch {
    // closed meanwhile: its own pend was reported on close
  }
}
