// The client's address for the per-IP limits: the peer of the socket, or, when the peer is a trusted proxy
// (TRUST_PROXY), the address that proxy appended to X-Forwarded-For.
import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'

/** `::ffff:1.2.3.4` (an IPv4 peer on a dual-stack socket) -> `1.2.3.4`. */
export const plainIp = (a: string) => a.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')

export function clientIp(req: IncomingMessage, proxies: string[]): string {
  const peer = plainIp(req.socket.remoteAddress ?? '')

  if (!proxies.includes(peer)) {
    return peer || 'unknown'
  }

  // the last address of X-Forwarded-For is the one our own proxy appended; the first ones are the client's claim
  const fwd =
    String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .pop()
      ?.trim() ?? ''

  return isIP(plainIp(fwd)) ? plainIp(fwd) : peer // not an address (a proxy that appends nothing, junk): count it as the proxy itself
}
